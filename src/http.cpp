#include "boundary/http.hpp"
#include <algorithm>
#include <cctype>
#include <ctime>
#include <unordered_map>

namespace boundary {
namespace {
bool token(char c) {
    auto u = static_cast<unsigned char>(c);
    return (u >= '0' && u <= '9') || (u >= 'A' && u <= 'Z') ||
           (u >= 'a' && u <= 'z') || std::string_view("!#$%&'*+-.^_`|~").find(c) != std::string_view::npos;
}
std::string lower(std::string_view s) {
    std::string out(s);
    for (char& c : out) if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + ('a' - 'A'));
    return out;
}
std::string_view trim(std::string_view s) {
    while (!s.empty() && (s.front() == ' ' || s.front() == '\t')) s.remove_prefix(1);
    while (!s.empty() && (s.back() == ' ' || s.back() == '\t')) s.remove_suffix(1);
    return s;
}
int hex(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}
std::string_view reason(int status) {
    switch (status) {
        case 200: return "OK";
        case 400: return "Bad Request";
        case 403: return "Forbidden";
        case 404: return "Not Found";
        case 405: return "Method Not Allowed";
        case 413: return "Content Too Large";
        case 414: return "URI Too Long";
        case 417: return "Expectation Failed";
        case 431: return "Request Header Fields Too Large";
        case 500: return "Internal Server Error";
        case 501: return "Not Implemented";
        case 503: return "Service Unavailable";
        case 505: return "HTTP Version Not Supported";
        default: return "Error";
    }
}
}

ParseResult parse_request(std::string_view input) {
    auto fail = [](int code) { return ParseResult{ParseState::error, {}, code}; };
    auto end = input.find("\r\n\r\n");
    if (end == std::string_view::npos) {
        if (input.size() > header_limit) return fail(431);
        for (std::size_t i = 0; i < input.size(); ++i) {
            if (input[i] == '\n' && (i == 0 || input[i - 1] != '\r')) return fail(400);
            if (input[i] == '\r' && i + 1 < input.size() && input[i + 1] != '\n') return fail(400);
            if (input[i] == '\0') return fail(400);
        }
        return {};
    }
    end += 4;
    if (end > header_limit) return fail(431);
    if (input.size() != end) return fail(400); // no bodies or buffered pipelining
    auto line_end = input.find("\r\n");
    auto line = input.substr(0, line_end);
    auto a = line.find(' '), b = line.rfind(' ');
    if (a == std::string_view::npos || a == b || a == 0 || b == a + 1) return fail(400);
    auto method = line.substr(0, a), target = line.substr(a + 1, b - a - 1);
    if (!std::all_of(method.begin(), method.end(), token)) return fail(400);
    if (line.substr(b + 1) != "HTTP/1.1") return fail(505);
    if (target.size() > 2048) return fail(414);
    if (target.front() != '/') return fail(400);
    for (char raw : target) {
        auto c = static_cast<unsigned char>(raw);
        if (c <= 32 || c >= 127 || c == '#' || c == '\\') return fail(400);
    }
    std::unordered_map<std::string, std::string> fields;
    std::size_t pos = line_end + 2, count = 0;
    while (pos < end - 2) {
        auto next = input.find("\r\n", pos);
        auto field = input.substr(pos, next - pos);
        auto colon = field.find(':');
        if (++count > 64) return fail(431);
        if (colon == std::string_view::npos || colon == 0) return fail(400);
        auto name = field.substr(0, colon), value = trim(field.substr(colon + 1));
        if (!std::all_of(name.begin(), name.end(), token)) return fail(400);
        for (char raw : value) {
            auto c = static_cast<unsigned char>(raw);
            if ((c < 32 && c != '\t') || c == 127) return fail(400);
        }
        auto key = lower(name);
        // This deliberately strict subset rejects all duplicate field names.
        if (!fields.emplace(key, std::string(value)).second) return fail(400);
        pos = next + 2;
    }
    auto host = fields.find("host");
    if (host == fields.end() || host->second.empty()) return fail(400);
    for (char raw : host->second) {
        auto c = static_cast<unsigned char>(raw);
        if (c <= 32 || c >= 127 || std::string_view("/\\@#,?").find(static_cast<char>(c)) != std::string_view::npos) return fail(400);
    }
    const bool cl = fields.contains("content-length"), te = fields.contains("transfer-encoding");
    if (cl && te) return fail(400);
    if (te) return fail(501);
    if (cl && fields.at("content-length") != "0") return fail(400);
    if (fields.contains("expect")) return fail(417);
    if (fields.contains("upgrade")) return fail(501);
    if (method != "GET" && method != "HEAD") return fail(405);
    return {ParseState::ready, {std::string(method), std::string(target)}, 200};
}

PathResult resolve_target(std::string_view target) {
    PathResult result;
    target = target.substr(0, target.find('?'));
    if (target.empty() || target.front() != '/' || target.size() > 2048) return {400, {}};
    std::string decoded;
    for (std::size_t i = 0; i < target.size(); ++i) {
        unsigned char c = static_cast<unsigned char>(target[i]);
        if (c == '%') {
            if (i + 2 >= target.size() || hex(target[i + 1]) < 0 || hex(target[i + 2]) < 0) return {400, {}};
            c = static_cast<unsigned char>(hex(target[i + 1]) * 16 + hex(target[i + 2]));
            i += 2;
        }
        if (c < 32 || c == 127 || c == '\\') return {400, {}};
        decoded += static_cast<char>(c);
    }
    std::size_t start = 1;
    while (start < decoded.size()) {
        auto end = decoded.find('/', start);
        if (end == std::string::npos) end = decoded.size();
        auto part = decoded.substr(start, end - start);
        if (part.empty() || part.size() > 255) return {400, {}};
        if (part.front() == '.') return {403, {}};
        result.parts.push_back(std::move(part));
        start = end + 1;
    }
    if (decoded.back() == '/') result.parts.push_back("index.html");
    if (result.parts.empty()) result.parts.push_back("index.html");
    return result;
}

std::string response_headers(int status, std::size_t length, std::string_view type) {
    char date[64]{};
    std::time_t now = std::time(nullptr);
    std::tm utc{};
    gmtime_r(&now, &utc);
    std::strftime(date, sizeof(date), "%a, %d %b %Y %H:%M:%S GMT", &utc);
    std::string out = "HTTP/1.1 " + std::to_string(status) + " " + std::string(reason(status)) + "\r\n";
    out += "Date: " + std::string(date) + "\r\nServer: boundary-http/0.1.0\r\n";
    out += "Content-Type: " + std::string(type) + "\r\nContent-Length: " + std::to_string(length) + "\r\n";
    out += "Connection: close\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-store\r\n";
    if (status == 405) out += "Allow: GET, HEAD\r\n";
    out += "\r\n";
    return out;
}
std::string response(int status, std::string_view body, bool head, std::string_view type) {
    auto out = response_headers(status, body.size(), type);
    if (!head) out.append(body);
    return out;
}
std::string error_response(int status, bool head) {
    return response(status, std::string(reason(status)) + "\n", head);
}
}
