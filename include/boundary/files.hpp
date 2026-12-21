#pragma once
#include "boundary/budget.hpp"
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
class Output {
    // Destruction runs in reverse order. Drop the buffer before returning credit.
    BodyBudget::Reservation reservation_;
public:
    std::string bytes;
    Output(std::string message = {}, BodyBudget::Reservation reservation = {}) noexcept
        : reservation_(std::move(reservation)), bytes(std::move(message)) {}
    Output(Output&&) noexcept = default;
    Output& operator=(Output other) noexcept {
        bytes.swap(other.bytes);
        std::swap(reservation_, other.reservation_);
        return *this;
    }
};
class Files {
    Fd root_;
    std::size_t max_bytes_;
    BodyBudget budget_;
public:
    Files(const std::string& root, std::size_t max_bytes, std::size_t max_buffered);
    Output serve(const Request& request) const;
    BodyBudget::Stats stats() const { return budget_.snapshot(); }
};
}
