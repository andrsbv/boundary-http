#pragma once
#include "boundary/files.hpp"
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <functional>
#include <mutex>
#include <thread>
#include <vector>

namespace boundary {
struct Task { std::uint64_t id; Request request; };
struct Completion { std::uint64_t id; std::string output; };
class Pool {
    Fd wake_;
    std::function<std::string(const Request&)> handler_;
    std::size_t capacity_, inflight_ = 0;
    std::mutex mutex_;
    std::condition_variable ready_;
    bool stopping_ = false;
    std::deque<Task> tasks_;
    std::deque<Completion> completed_;
    std::vector<std::thread> threads_;
    void worker();
public:
    Pool(std::size_t threads, std::size_t capacity, std::function<std::string(const Request&)> handler);
    ~Pool();
    Pool(const Pool&) = delete;
    Pool& operator=(const Pool&) = delete;
    int notification_fd() const { return wake_.get(); }
    bool submit(Task task);
    std::deque<Completion> take();
};
}
