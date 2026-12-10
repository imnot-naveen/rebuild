#include <array>
#include <charconv>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string_view>

int main(int argc, char** argv) {
    if (argc != 2) {
        std::cerr << "Pass an offer count of 1000, 10000 or 100000.\n";
        return 2;
    }

    const std::string_view argument{argv[1]};
    int offer_count{};
    const auto [end, error] = std::from_chars(argument.data(), argument.data() + argument.size(), offer_count);
    if (error != std::errc{} || end != argument.data() + argument.size() ||
        (offer_count != 1000 && offer_count != 10000 && offer_count != 100000)) {
        std::cerr << "Unsupported offer count.\n";
        return 2;
    }

    std::uint32_t seed = 20270118;
    const auto next = [&seed] {
        seed = seed * 1664525u + 1013904223u;
        return seed;
    };

    for (int quantity : std::array{16, 32, 48, 64}) {
        for (int offer = 0; offer < offer_count; ++offer) {
            const auto distance = next() % 25000u;
            const auto available = (next() >> 16) % 128u + 1u;
            std::cout << quantity << '\t' << std::setfill('0') << std::setw(6) << offer
                      << '\t' << distance << '\t' << available << '\n';
        }
    }
    return std::cout ? 0 : 1;
}
