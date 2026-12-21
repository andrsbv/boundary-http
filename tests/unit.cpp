#include "boundary/http.hpp"
#include "boundary/pool.hpp"
#include <array>
#include <chrono>
#include <cstdlib>
#include <future>
#include <iostream>
#include <limits>
#include <poll.h>
#include <random>
#include <stdexcept>
#include <string>
#include <thread>
#include <type_traits>
#include <vector>

namespace {
unsigned checks = 0;
void check(bool condition, const char* name) {
    if (!condition) { std::cerr << "FAIL: " << name << '\n'; std::exit(1); }
    ++checks;
}
std::string request(std::string headers = "Host: localhost\r\n", std::string target = "/") {
    return "GET " + target + " HTTP/1.1\r\n" + headers + "\r\n";
}

void check_budget() {
    using boundary::BodyBudget;
    using boundary::Output;
    static_assert(!std::is_copy_constructible_v<Output>);
    static_assert(std::is_nothrow_move_constructible_v<Output>);
    static_assert(!std::is_copy_assignable_v<BodyBudget::Reservation>);
    BodyBudget budget(12);
    {
        Output first("body", budget.reserve(4));
        Output second("contents", budget.reserve(8));
        check(budget.snapshot().in_use == 12, "exact byte bound allowed");
        check(!budget.reserve(std::numeric_limits<std::size_t>::max()), "addition cannot wrap");
        check(bool(budget.reserve(0)), "empty file at capacity");
        second = std::move(first);
        check(second.bytes == "body" && budget.snapshot().in_use == 4, "move assignment releases old charge");
    }
    check(budget.snapshot().in_use == 0, "moved reservation released once");
    {
        // Keep successful reservations alive until every contender has finished.
        std::array<BodyBudget::Reservation, 8> held;
        std::promise<void> start;
        auto go = start.get_future().share();
        std::vector<std::jthread> threads;
        for (std::size_t i = 0; i < held.size(); ++i)
            threads.emplace_back([&, i] {
                if (go.wait_for(std::chrono::seconds(5)) == std::future_status::ready)
                    held[i] = budget.reserve(4);
            });
        start.set_value();
        threads.clear(); // join before examining the shared snapshot
        const auto s = budget.snapshot();
        check(s.in_use == 12 && s.peak == s.limit, "concurrent reservations respect the cap");
        check(s.rejections == 6, "one overflow and five contending requests rejected");
    }
    check(budget.snapshot().in_use == 0, "all thread reservations released");

    boundary::Pool pool(1, 1, [&](const boundary::Request& req) {
        Output out("abcdefghijkl", budget.reserve(12));
        if (req.target == "/fail") throw std::runtime_error("synthetic handler error");
        return out;
    });
    pollfd event{pool.notification_fd(), POLLIN, 0};
    check(pool.submit({7, {"GET", "/hold"}}) && ::poll(&event, 1, 2000) == 1, "file completed");
    check(budget.snapshot().in_use == 12, "completion still charged in the pool");
    {
        auto completed = pool.take();
        check(completed.size() == 1 && !budget.reserve(1), "take frees a task slot but keeps the charge");
        Output socket = std::move(completed.front().output);
        completed.clear();
        check(socket.bytes.size() == 12 && budget.snapshot().in_use == 12, "sender owns charge");
    }
    check(budget.snapshot().in_use == 0, "sender destruction frees charge");
    check(pool.submit({8, {"GET", "/fail"}}) && ::poll(&event, 1, 2000) == 1, "exception completed");
    auto failed = pool.take();
    check(failed.size() == 1 && failed.front().output.bytes.starts_with("HTTP/1.1 500")
          && budget.snapshot().in_use == 0, "exception unwinds charge");
    check(pool.submit({9, {"GET", "/late"}}) && ::poll(&event, 1, 2000) == 1, "late result completed");
    pool.take().clear();
    check(budget.snapshot().in_use == 0, "discarding a late result frees its charge");
}
}
int main() {
    using boundary::ParseState;
    using namespace std::chrono_literals;
    check_budget();
    check(boundary::parse_request(request()).state == ParseState::ready, "GET with host");
    auto valid = request();
    for (std::size_t i = 0; i < valid.size(); ++i)
        if (boundary::parse_request(std::string_view(valid).substr(0, i)).state != ParseState::more) {
            std::cerr << "FAIL: fragmented valid request prefix\n"; return 1;
        }
    check(true, "every valid prefix waits for completion");
    const std::vector<std::pair<std::string, int>> invalid = {
        {"GET / HTTP/1.1\nHost: x\n\n", 400},
        {"GET / HTTP/1.0\r\nHost: x\r\n\r\n", 505},
        {"POST / HTTP/1.1\r\nHost: x\r\n\r\n", 405},
        {request(""), 400},
        {request("Host: x\r\nHOST: y\r\n"), 400},
        {request("Host: x\r\nContent-Length: 0\r\ncontent-length: 0\r\n"), 400},
        {request("Host: x\r\nContent-Length: 0, 0\r\n"), 400},
        {request("Host: x\r\nContent-Length: -1\r\n"), 400},
        {request("Host: x\r\nContent-Length: 4\r\n"), 400},
        {request("Host: x\r\nContent-Length: 0\r\nTransfer-Encoding: chunked\r\n"), 400},
        {request("Host: x\r\nTransfer-Encoding: chunked\r\n"), 501},
        {request("Host : x\r\n"), 400},
        {request("Host: x\r\n folded\r\n"), 400},
        {request("Host: x\r\nX: a\nb\r\n"), 400},
        {request("Host: user@host\r\n"), 400},
        {request("Host: x\r\nExpect: 100-continue\r\n"), 417},
        {request("Host: x\r\nUpgrade: websocket\r\n"), 501},
        {request("Host: x\r\n", "http://x/"), 400},
        {request("Host: x\r\n", "/#fragment"), 400},
        {request("Host: x\r\n", "/" + std::string(2049, 'a')), 414},
        {request() + request(), 400},
        {request() + "body", 400},
        {"GET / HTTP/1.1\r\nX: " + std::string(17000, 'x'), 431}
    };
    for (const auto& [input, code] : invalid) {
        auto parsed = boundary::parse_request(input);
        check(parsed.state == ParseState::error && parsed.status == code, "strict request rejection");
    }
    check(boundary::parse_request(request("Host: x\r\nContent-Length: 0\r\n")).state == ParseState::ready, "explicit zero length");
    check(boundary::parse_request("HEAD / HTTP/1.1\r\nhost: x\r\n\r\n").request.method == "HEAD", "HEAD");
    for (const auto& path : {"/../secret", "/%2e%2e/secret", "/.env", "/a/.git/config"})
        check(boundary::resolve_target(path).status == 403, "dot paths rejected");
    for (const auto& path : {"/%00", "/%5c", "/%0a", "/%zz", "/%", "//x", "/%2fx"})
        check(boundary::resolve_target(path).status == 400, "malformed/ambiguous paths rejected");
    check(boundary::resolve_target("/").parts == std::vector<std::string>{"index.html"}, "root index");
    check(boundary::resolve_target("/docs/").parts == std::vector<std::string>{"docs", "index.html"}, "directory index");
    check(boundary::resolve_target("/a%20b.txt?ignored=yes").parts == std::vector<std::string>{"a b.txt"}, "decode once, strip query");
    check(boundary::resolve_target("/%252e%252e").parts == std::vector<std::string>{"%2e%2e"}, "no recursive percent decoding");
    auto head = boundary::response(200, "hello", true);
    check(head.ends_with("\r\n\r\n") && head.find("Content-Length: 5\r\n") != std::string::npos, "HEAD representation length");

    std::mt19937 random(72819);
    for (unsigned trial = 0; trial < 10000; ++trial) {
        std::string bytes(random() % 512, '\0');
        for (char& c : bytes) c = static_cast<char>(random() % 256);
        (void)boundary::parse_request(bytes);
        (void)boundary::resolve_target(bytes);
    }

    std::promise<void> started, release;
    auto gate = release.get_future().share();
    boundary::Pool pool(1, 2, [&](const boundary::Request& r) {
        if (r.target == "/first") { started.set_value(); gate.wait_for(2s); }
        return r.target;
    });
    check(pool.submit({4, {"GET", "/first"}}), "first task accepted");
    check(started.get_future().wait_for(1s) == std::future_status::ready, "worker starts independently");
    check(pool.submit({5, {"GET", "/second"}}), "queued task accepted");
    check(!pool.submit({6, {"GET", "/third"}}), "running plus queued work bounded");
    release.set_value();
    pollfd event{pool.notification_fd(), POLLIN, 0};
    check(::poll(&event, 1, 1000) == 1, "eventfd wakes reactor");
    check(!pool.submit({6, {"GET", "/third"}}), "unconsumed results retain capacity credit");
    std::vector<std::uint64_t> ids;
    const auto until = std::chrono::steady_clock::now() + 2s;
    while (ids.size() < 2 && std::chrono::steady_clock::now() < until) {
        for (auto& item : pool.take()) ids.push_back(item.id);
        if (ids.size() < 2) (void)::poll(&event, 1, 100);
    }
    check(ids == std::vector<std::uint64_t>{4, 5}, "completion identities preserved");
    check(pool.submit({6, {"GET", "/third"}}), "capacity released after consumption");
    std::cout << checks << " core checks passed; 10000 seeded parser/path smoke inputs completed\n";
}
