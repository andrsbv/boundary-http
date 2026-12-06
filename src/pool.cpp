#include "boundary/pool.hpp"
#include <cerrno>
#include <stdexcept>
#include <sys/eventfd.h>
#include <unistd.h>

namespace boundary {
Pool::Pool(std::size_t threads, std::size_t capacity, std::function<std::string(const Request&)> handler)
    : wake_(::eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC)), handler_(std::move(handler)), capacity_(capacity) {
    if (!wake_ || !threads || !capacity) throw std::runtime_error("invalid worker pool configuration");
    try {
        for (std::size_t i = 0; i < threads; ++i) threads_.emplace_back([this] { worker(); });
    } catch (...) {
        { std::lock_guard lock(mutex_); stopping_ = true; }
        ready_.notify_all();
        for (auto& thread : threads_) thread.join();
        throw;
    }
}
Pool::~Pool() {
    { std::lock_guard lock(mutex_); stopping_ = true; tasks_.clear(); }
    ready_.notify_all();
    for (auto& thread : threads_) thread.join();
}
bool Pool::submit(Task task) {
    { std::lock_guard lock(mutex_);
      if (stopping_ || inflight_ >= capacity_) return false;
      ++inflight_;
      tasks_.push_back(std::move(task)); }
    ready_.notify_one();
    return true;
}
void Pool::worker() {
    for (;;) {
        Task task;
        { std::unique_lock lock(mutex_);
          ready_.wait(lock, [this] { return stopping_ || !tasks_.empty(); });
          if (stopping_) return;
          task = std::move(tasks_.front()); tasks_.pop_front(); }
        std::string output;
        try { output = handler_(task.request); }
        catch (...) { output = error_response(500, task.request.method == "HEAD"); }
        { std::lock_guard lock(mutex_); completed_.push_back({task.id, std::move(output)}); }
        std::uint64_t one = 1;
        ssize_t n;
        do { n = ::write(wake_.get(), &one, sizeof(one)); } while (n < 0 && errno == EINTR);
        // EAGAIN means the counter already contains a pending wake-up.
    }
}
std::deque<Completion> Pool::take() {
    std::uint64_t count;
    while (::read(wake_.get(), &count, sizeof(count)) > 0) {}
    std::lock_guard lock(mutex_);
    std::deque<Completion> out;
    out.swap(completed_);
    inflight_ -= out.size();
    return out;
}
}
