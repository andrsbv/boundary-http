#include "boundary/files.hpp"
#include <cerrno>
#include <cstdint>
#include <fcntl.h>
#include <stdexcept>
#include <sys/stat.h>
#include <unistd.h>

namespace boundary {
Fd::~Fd() { if (value_ >= 0) ::close(value_); }
Fd& Fd::operator=(Fd&& other) noexcept {
    if (this != &other) {
        if (value_ >= 0) ::close(value_);
        value_ = std::exchange(other.value_, -1);
    }
    return *this;
}
Files::Files(const std::string& root, std::size_t max_bytes, std::size_t max_buffered) :
    root_(::open(root.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW)), max_bytes_(max_bytes),
    budget_(max_buffered) {
    if (max_buffered < max_bytes)
        throw std::runtime_error("--max-buffered-bytes must cover --max-file-bytes");
    if (!root_) throw std::runtime_error("document root must be an accessible, non-symlink directory");
}
Output Files::serve(const Request& request) const {
    const bool head = request.method == "HEAD";
    auto target = resolve_target(request.target);
    if (target.status != 200) return error_response(target.status, head);
    Fd current;
    int directory = root_.get();
    for (std::size_t i = 0; i < target.parts.size(); ++i) {
        const bool last = i + 1 == target.parts.size();
        Fd next(::openat(directory, target.parts[i].c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK | (last ? 0 : O_DIRECTORY)));
        if (!next) return error_response(errno == ENOENT ? 404 : 403, head);
        current = std::move(next);
        directory = current.get();
    }
    struct stat st{};
    if (::fstat(current.get(), &st) != 0) return error_response(500, head);
    if (!S_ISREG(st.st_mode)) return error_response(403, head);
    if (st.st_size < 0 || static_cast<std::uintmax_t>(st.st_size) > max_bytes_) return error_response(413, head);
    std::string_view type = "application/octet-stream";
    const auto& name = target.parts.back();
    if (name.ends_with(".html")) type = "text/html; charset=utf-8";
    else if (name.ends_with(".txt")) type = "text/plain; charset=utf-8";
    else if (name.ends_with(".css")) type = "text/css; charset=utf-8";
    else if (name.ends_with(".js")) type = "text/javascript; charset=utf-8";
    else if (name.ends_with(".json")) type = "application/json";
    const auto size = static_cast<std::size_t>(st.st_size);
    auto headers = response_headers(200, size, type);
    if (head) return headers;

    auto reservation = budget_.reserve(size);
    if (!reservation) return error_response(503);
    const auto offset = headers.size();
    Output result(std::move(headers), std::move(reservation));
    // Read straight into the final response, avoiding a second full-size copy.
    result.bytes.resize(offset + size);
    std::size_t received = 0;
    while (received < size) {
        auto n = ::read(current.get(), result.bytes.data() + offset + received, size - received);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return error_response(500, head); // file changed during read
        received += static_cast<std::size_t>(n);
    }
    // Detect growth; in-place mutation with equal size is outside this stable-root model.
    char extra;
    ssize_t n;
    do { n = ::read(current.get(), &extra, 1); } while (n < 0 && errno == EINTR);
    if (n != 0) return error_response(500, head);
    return result;
}
}
