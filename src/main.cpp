#include "boundary/files.hpp"
#include "boundary/pool.hpp"
#include <algorithm>
#include <array>
#include <arpa/inet.h>
#include <cerrno>
#include <charconv>
#include <chrono>
#include <csignal>
#include <cstdint>
#include <iostream>
#include <limits>
#include <pthread.h>
#include <stdexcept>
#include <string>
#include <sys/epoll.h>
#include <sys/resource.h>
#include <sys/signalfd.h>
#include <sys/socket.h>
#include <unordered_map>
#include <unistd.h>

using boundary::Fd;
using Clock = std::chrono::steady_clock;
using Milliseconds = std::chrono::milliseconds;

namespace {
struct Config {
    std::string bind = "127.0.0.1", root = "www";
    unsigned port = 8080, threads = 4, max_connections = 128, max_pending = 32;
    unsigned max_buffered_bytes = 64 * 1024 * 1024;
    unsigned timeout_ms = 5000, drain_ms = 1000, max_file_bytes = 1024 * 1024;
};
unsigned number(std::string_view text, unsigned minimum, unsigned maximum) {
    unsigned value = 0;
    auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), value);
    if (error != std::errc{} || end != text.data() + text.size() || value < minimum || value > maximum)
        throw std::runtime_error("numeric option outside its documented range");
    return value;
}
void usage() {
    std::cout << "boundary-http 0.1.0 — Linux HTTP/1.1 systems laboratory\n"
                 "--root DIR              document root (www)\n"
                 "--bind IPv4             listen address (127.0.0.1)\n"
                 "--port 0..65535         port; 0 selects an available port (8080)\n"
                 "--threads 1..32         file workers (4)\n"
                 "--max-connections 1..4096 (128)\n"
                 "--max-pending 1..4096   queued + running + completed file tasks (32)\n"
                 "--timeout-ms 100..60000 absolute deadline per connection stage (5000)\n"
                 "--drain-ms 100..10000   network shutdown grace period (1000)\n"
                 "--max-file-bytes 1..16777216 (1048576)\n"
                 "--max-buffered-bytes 1..4294967295 (67108864), at least --max-file-bytes\n"
                 "GET/HEAD only. One response per connection. No TLS or authentication.\n";
}
enum class Stage { reading, waiting, writing };
struct Connection {
    Fd fd;
    Stage stage = Stage::reading;
    Clock::time_point deadline;
    std::string input;
    boundary::Output output;
    std::size_t sent = 0;
};
class Server {
    Config config_;
    boundary::Files files_;
    Fd epoll_, signals_, listener_;
    boundary::Pool pool_;
    std::unordered_map<std::uint64_t, Connection> connections_;
    std::uint64_t next_id_ = 4, accepted_ = 0, sent_ = 0, expired_ = 0, overloaded_ = 0;
    bool draining_ = false;
    Clock::time_point drain_deadline_{};

    bool watch(int fd, std::uint32_t events, std::uint64_t id, int operation = EPOLL_CTL_ADD) {
        epoll_event event{};
        event.events = events;
        event.data.u64 = id;
        return ::epoll_ctl(epoll_.get(), operation, fd, &event) == 0;
    }
    void close(std::uint64_t id) {
        auto it = connections_.find(id);
        if (it == connections_.end()) return;
        ::epoll_ctl(epoll_.get(), EPOLL_CTL_DEL, it->second.fd.get(), nullptr);
        connections_.erase(it);
    }
    void output(std::uint64_t id, boundary::Output message) {
        auto it = connections_.find(id);
        if (it == connections_.end()) return; // late completion for a closed generation
        auto& c = it->second;
        const int operation = c.stage == Stage::waiting ? EPOLL_CTL_ADD : EPOLL_CTL_MOD;
        c.stage = Stage::writing;
        c.output = std::move(message);
        c.input.clear();
        c.sent = 0;
        c.deadline = Clock::now() + Milliseconds(config_.timeout_ms);
        if (!watch(c.fd.get(), EPOLLOUT | EPOLLRDHUP, id, operation)) close(id);
    }
    std::string metrics() const {
        const auto body = files_.stats();
        return "{\"accepted\":" + std::to_string(accepted_) +
               ",\"active\":" + std::to_string(connections_.size()) +
               ",\"responses_sent\":" + std::to_string(sent_) +
               ",\"timeouts\":" + std::to_string(expired_) +
               ",\"overload_rejections\":" + std::to_string(overloaded_ + body.rejections) +
               ",\"body_bytes_limit\":" + std::to_string(body.limit) +
               ",\"body_bytes_in_use\":" + std::to_string(body.in_use) +
               ",\"body_bytes_peak\":" + std::to_string(body.peak) +
               ",\"body_rejections\":" + std::to_string(body.rejections) + "}\n";
    }
    void dispatch(std::uint64_t id, boundary::Request request) {
        const bool head = request.method == "HEAD";
        auto path = std::string_view(request.target).substr(0, request.target.find('?'));
        if (path == "/_health" || path == "/_metrics") {
            output(id, boundary::response(200, path == "/_health" ? "{\"status\":\"ok\"}\n" : metrics(), head, "application/json"));
            return;
        }
        if (!pool_.submit({id, std::move(request)})) {
            ++overloaded_;
            output(id, boundary::error_response(503, head));
            return;
        }
        auto& c = connections_.at(id);
        ::epoll_ctl(epoll_.get(), EPOLL_CTL_DEL, c.fd.get(), nullptr);
        c.stage = Stage::waiting;
        c.deadline = Clock::now() + Milliseconds(config_.timeout_ms);
        c.input.clear();
    }
    void accept_connections() {
        for (int budget = 0; budget < 64; ++budget) {
            Fd fd(::accept4(listener_.get(), nullptr, nullptr, SOCK_NONBLOCK | SOCK_CLOEXEC));
            if (!fd) {
                if (errno == EINTR) { --budget; continue; }
                break;
            }
            ++accepted_;
            if (connections_.size() >= config_.max_connections) { ++overloaded_; continue; }
            if (next_id_ == std::numeric_limits<std::uint64_t>::max()) throw std::runtime_error("connection generation exhausted");
            const auto id = next_id_++;
            if (!watch(fd.get(), EPOLLIN | EPOLLRDHUP, id)) continue;
            Connection c;
            c.fd = std::move(fd);
            c.deadline = Clock::now() + Milliseconds(config_.timeout_ms);
            connections_.emplace(id, std::move(c));
        }
    }
    void read(std::uint64_t id) {
        auto& c = connections_.at(id);
        std::array<char, 4096> buffer{};
        for (;;) {
            const auto remaining = boundary::header_limit + 1 - c.input.size();
            auto n = ::recv(c.fd.get(), buffer.data(), std::min(buffer.size(), remaining), 0);
            if (n < 0 && errno == EINTR) continue;
            if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) return;
            if (n < 0) { close(id); return; }
            if (n == 0) { output(id, boundary::error_response(400)); return; }
            const auto previous = c.input.size();
            c.input.append(buffer.data(), static_cast<std::size_t>(n));
            // Inspect only newly received bytes plus the CRLF boundary. A client
            // sending one byte at a time must not force repeated full scans.
            for (auto p = previous > 0 ? previous - 1 : 0; p < c.input.size(); ++p) {
                if (c.input[p] == '\0' ||
                    (c.input[p] == '\n' && (p == 0 || c.input[p - 1] != '\r')) ||
                    (c.input[p] == '\r' && p + 1 < c.input.size() && c.input[p + 1] != '\n')) {
                    output(id, boundary::error_response(400)); return;
                }
            }
            if (c.input.size() <= boundary::header_limit &&
                c.input.find("\r\n\r\n", previous > 3 ? previous - 3 : 0) == std::string::npos) continue;
            auto parsed = boundary::parse_request(c.input);
            if (parsed.state == boundary::ParseState::error) { output(id, boundary::error_response(parsed.status)); return; }
            if (parsed.state == boundary::ParseState::ready) { dispatch(id, std::move(parsed.request)); return; }
        }
    }
    void write(std::uint64_t id) {
        auto& c = connections_.at(id);
        std::size_t budget = 64 * 1024;
        const auto& bytes = c.output.bytes;
        while (c.sent < bytes.size() && budget > 0) {
            auto n = ::send(c.fd.get(), bytes.data() + c.sent, std::min(budget, bytes.size() - c.sent), MSG_NOSIGNAL);
            if (n < 0 && errno == EINTR) continue;
            if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) return;
            if (n <= 0) { close(id); return; }
            const auto amount = static_cast<std::size_t>(n);
            c.sent += amount;
            budget -= amount;
        }
        if (c.sent == bytes.size()) { ++sent_; close(id); }
    }
    void drain() {
        signalfd_siginfo info{};
        while (::read(signals_.get(), &info, sizeof(info)) > 0) {}
        if (draining_) return;
        draining_ = true;
        drain_deadline_ = Clock::now() + Milliseconds(config_.drain_ms);
        ::epoll_ctl(epoll_.get(), EPOLL_CTL_DEL, listener_.get(), nullptr);
        listener_ = Fd{};
    }
public:
    Server(Config config, const sigset_t& mask) : config_(std::move(config)),
        files_(config_.root, config_.max_file_bytes, config_.max_buffered_bytes),
        epoll_(::epoll_create1(EPOLL_CLOEXEC)), signals_(::signalfd(-1, &mask, SFD_NONBLOCK | SFD_CLOEXEC)),
        listener_(::socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0)),
        pool_(config_.threads, config_.max_pending, [this](const boundary::Request& request) { return files_.serve(request); }) {
        if (!epoll_ || !signals_ || !listener_) throw std::runtime_error("cannot create reactor descriptors");
        rlimit limit{};
        if (::getrlimit(RLIMIT_NOFILE, &limit) == 0 && limit.rlim_cur != RLIM_INFINITY &&
            (limit.rlim_cur <= 32 || config_.max_connections > limit.rlim_cur - 32))
            throw std::runtime_error("max-connections exceeds the process file-descriptor budget");
        int yes = 1;
        if (::setsockopt(listener_.get(), SOL_SOCKET, SO_REUSEADDR, &yes, sizeof(yes)) != 0)
            throw std::runtime_error("cannot configure listener");
        sockaddr_in address{};
        address.sin_family = AF_INET;
        address.sin_port = htons(static_cast<std::uint16_t>(config_.port));
        if (::inet_pton(AF_INET, config_.bind.c_str(), &address.sin_addr) != 1) throw std::runtime_error("bind must be a numeric IPv4 address");
        if (::bind(listener_.get(), reinterpret_cast<sockaddr*>(&address), sizeof(address)) != 0 || ::listen(listener_.get(), 128) != 0)
            throw std::runtime_error("cannot bind/listen on the requested address and port");
        socklen_t size = sizeof(address);
        if (::getsockname(listener_.get(), reinterpret_cast<sockaddr*>(&address), &size) != 0)
            throw std::runtime_error("cannot inspect listening port");
        if (!watch(listener_.get(), EPOLLIN, 1) || !watch(signals_.get(), EPOLLIN, 2) || !watch(pool_.notification_fd(), EPOLLIN, 3))
            throw std::runtime_error("cannot register reactor descriptors");
        std::cout << "LISTENING " << config_.bind << ':' << ntohs(address.sin_port) << std::endl;
    }
    int run() {
        std::array<epoll_event, 128> events{};
        for (;;) {
            const int n = ::epoll_wait(epoll_.get(), events.data(), static_cast<int>(events.size()), 50);
            if (n < 0 && errno != EINTR) throw std::runtime_error("epoll_wait failed");
            for (int i = 0; i < n; ++i) {
                const auto id = events[static_cast<std::size_t>(i)].data.u64;
                const auto flags = events[static_cast<std::size_t>(i)].events;
                if (id == 1) { if (!draining_) accept_connections(); continue; }
                if (id == 2) { drain(); continue; }
                if (id == 3) { for (auto& done : pool_.take()) output(done.id, std::move(done.output)); continue; }
                auto it = connections_.find(id);
                if (it == connections_.end()) continue;
                if (flags & (EPOLLERR | EPOLLHUP)) { close(id); continue; }
                if (it->second.stage == Stage::reading && (flags & (EPOLLIN | EPOLLRDHUP))) read(id);
                else if (it->second.stage == Stage::writing && (flags & EPOLLOUT)) write(id);
            }
            const auto now = Clock::now();
            for (auto it = connections_.begin(); it != connections_.end();) {
                if (now >= it->second.deadline || (draining_ && now >= drain_deadline_)) {
                    const auto id = it->first;
                    ++it; ++expired_; close(id);
                } else ++it;
            }
            if (draining_ && connections_.empty()) break;
        }
        std::cerr << "STOPPED " << metrics();
        return 0;
    }
};
}

int main(int argc, char** argv) {
    try {
        Config config;
        for (int i = 1; i < argc; ++i) {
            std::string_view option(argv[i]);
            if (option == "--help") { usage(); return 0; }
            if (option == "--version") { std::cout << "0.1.0\n"; return 0; }
            if (++i >= argc) throw std::runtime_error("option requires a value; use --help");
            std::string_view value(argv[i]);
            if (option == "--root") config.root = value;
            else if (option == "--bind") config.bind = value;
            else if (option == "--port") config.port = number(value, 0, 65535);
            else if (option == "--threads") config.threads = number(value, 1, 32);
            else if (option == "--max-connections") config.max_connections = number(value, 1, 4096);
            else if (option == "--max-pending") config.max_pending = number(value, 1, 4096);
            else if (option == "--timeout-ms") config.timeout_ms = number(value, 100, 60000);
            else if (option == "--drain-ms") config.drain_ms = number(value, 100, 10000);
            else if (option == "--max-buffered-bytes")
                config.max_buffered_bytes = number(value, 1, std::numeric_limits<unsigned>::max());
            else if (option == "--max-file-bytes") config.max_file_bytes = number(value, 1, 16 * 1024 * 1024);
            else throw std::runtime_error("unknown option; use --help");
        }
        sigset_t mask;
        ::sigemptyset(&mask);
        ::sigaddset(&mask, SIGINT);
        ::sigaddset(&mask, SIGTERM);
        if (::pthread_sigmask(SIG_BLOCK, &mask, nullptr) != 0) throw std::runtime_error("cannot configure shutdown signals");
        Server server(std::move(config), mask);
        return server.run();
    } catch (const std::exception& error) {
        std::cerr << "boundary-http: " << error.what() << '\n';
        return 1;
    }
}
