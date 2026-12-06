CXX ?= g++
CXXFLAGS ?= -std=c++20 -O2 -g -Wall -Wextra -Wpedantic -Wconversion -Werror
CPPFLAGS += -Iinclude
LDLIBS += -pthread
COMMON = src/http.cpp src/files.cpp src/pool.cpp
HEADERS = $(wildcard include/boundary/*.hpp)

.PHONY: all test clean sanitize
all: build/boundary-http

build:
	mkdir -p build

build/boundary-http: src/main.cpp $(COMMON) $(HEADERS) | build
	$(CXX) $(CPPFLAGS) $(CXXFLAGS) src/main.cpp $(COMMON) $(LDFLAGS) $(LDLIBS) -o $@

build/unit-tests: tests/unit.cpp $(COMMON) $(HEADERS) | build
	$(CXX) $(CPPFLAGS) $(CXXFLAGS) tests/unit.cpp $(COMMON) $(LDFLAGS) $(LDLIBS) -o $@

test: build/boundary-http build/unit-tests
	./build/unit-tests
	python3 -m unittest discover -s tests -p 'test_*.py' -v

sanitize:
	$(MAKE) clean
	$(MAKE) test CXXFLAGS='-std=c++20 -O1 -g -Wall -Wextra -Wpedantic -Wconversion -Werror -fsanitize=address,undefined -fno-omit-frame-pointer -fno-pie' LDFLAGS='-fsanitize=address,undefined -no-pie'

clean:
	rm -rf build
