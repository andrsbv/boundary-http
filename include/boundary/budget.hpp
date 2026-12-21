#pragma once
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <utility>

namespace boundary {
// One reservation follows a file body from allocation to socket teardown.
// The shared state also survives a completion that outlives its producer.
class BodyBudget {
public:
    struct Stats {
        std::size_t limit, in_use = 0, peak = 0;
        std::uint64_t rejections = 0;
    };
private:
    struct State {
        explicit State(std::size_t limit) : stats{limit} {}
        std::mutex mutex;
        Stats stats;
    };
    std::shared_ptr<State> state_;
public:
    class Reservation {
        friend class BodyBudget;
        std::shared_ptr<State> state_;
        std::size_t size_ = 0;
        Reservation(const std::shared_ptr<State>& state, std::size_t size) noexcept
            : state_(state), size_(size) {}
    public:
        Reservation() = default;
        Reservation(const Reservation&) = delete;
        Reservation(Reservation&&) noexcept = default;
        Reservation& operator=(Reservation other) noexcept {
            state_.swap(other.state_);
            std::swap(size_, other.size_);
            return *this;
        }
        ~Reservation() {
            if (state_) {
                std::lock_guard lock(state_->mutex);
                state_->stats.in_use -= size_;
            }
        }
        explicit operator bool() const noexcept { return static_cast<bool>(state_); }
    };

    explicit BodyBudget(std::size_t limit) : state_(std::make_shared<State>(limit)) {}
    Reservation reserve(std::size_t bytes) const {
        std::lock_guard lock(state_->mutex);
        auto& s = state_->stats;
        if (bytes > s.limit - s.in_use) {
            ++s.rejections;
            return {};
        }
        s.in_use += bytes;
        s.peak = std::max(s.peak, s.in_use);
        return {state_, bytes};
    }
    Stats snapshot() const {
        std::lock_guard lock(state_->mutex);
        return state_->stats;
    }
};
}
