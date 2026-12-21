#pragma once
#include <cstddef>
#include <string>
#include <string_view>
#include <vector>

namespace boundary {
inline constexpr std::size_t header_limit = 16 * 1024;
struct Request { std::string method, target; };
enum class ParseState { more, ready, error };
struct ParseResult {
    ParseState state = ParseState::more;
    Request request;
    int status = 400;
};
ParseResult parse_request(std::string_view input);
struct PathResult { int status = 200; std::vector<std::string> parts; };
PathResult resolve_target(std::string_view target);
std::string response_headers(int status, std::size_t length, std::string_view type);
std::string response(int status, std::string_view body, bool head = false,
                     std::string_view type = "text/plain; charset=utf-8");
std::string error_response(int status, bool head = false);
}
