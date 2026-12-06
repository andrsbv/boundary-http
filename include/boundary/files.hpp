#pragma once
#include "boundary/http.hpp"
#include <utility>

namespace boundary {
class Fd {
    int value_ = -1;
public:
    explicit Fd(int value = -1) : value_(value) {}
    ~Fd();
    Fd(const Fd&) = delete;
    Fd& operator=(const Fd&) = delete;
    Fd(Fd&& other) noexcept : value_(std::exchange(other.value_, -1)) {}
    Fd& operator=(Fd&& other) noexcept;
    int get() const { return value_; }
    explicit operator bool() const { return value_ >= 0; }
};
class Files {
    Fd root_;
    std::size_t max_bytes_;
public:
    Files(const std::string& root, std::size_t max_bytes);
    std::string serve(const Request& request) const;
};
}
