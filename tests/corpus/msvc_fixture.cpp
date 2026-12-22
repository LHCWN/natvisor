#include <array>
#include <cstddef>
#include <optional>
#include <vector>

#ifdef _MSC_VER
#define NATVISOR_NOINLINE __declspec(noinline)
#else
#define NATVISOR_NOINLINE __attribute__((noinline))
#endif

std::vector<int> msvc_vector{11, 22, 33};
std::array<int, 3> msvc_array{4, 5, 6};
std::optional<int> msvc_optional{42};
std::optional<int> msvc_optional_empty;

extern "C" NATVISOR_NOINLINE void natvisor_stop() {
    volatile int keep = msvc_vector[0] + msvc_array[0] + (msvc_optional ? *msvc_optional : 0);
    (void)keep;
}

int main() {
    natvisor_stop();
    return 0;
}
