#include <array>
#include <cstddef>
#include <list>
#include <map>
#include <memory>
#include <optional>
#include <utility>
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
std::pair<int, int> msvc_pair{11, 22};
std::list<int> msvc_list{10, 20};
std::map<int, int> msvc_map{{1, 10}, {2, 20}};
std::unique_ptr<int> msvc_unique_ptr{std::make_unique<int>(42)};
std::unique_ptr<int> msvc_unique_ptr_empty;
std::shared_ptr<int> msvc_shared_ptr{std::make_shared<int>(43)};
std::shared_ptr<int> msvc_shared_ptr_empty;
std::weak_ptr<int> msvc_weak_ptr{msvc_shared_ptr};
std::weak_ptr<int> msvc_weak_ptr_empty;
std::vector<int>::iterator msvc_vector_iterator{msvc_vector.begin() + 1};
std::list<int>::iterator msvc_list_iterator{msvc_list.begin()};

extern "C" NATVISOR_NOINLINE void natvisor_stop() {
    volatile int keep = msvc_vector[0] + msvc_array[0] + (msvc_optional ? *msvc_optional : 0) +
        msvc_pair.first + msvc_list.front() + msvc_map.begin()->first +
        *msvc_unique_ptr + *msvc_shared_ptr;
    (void)keep;
}

int main() {
    natvisor_stop();
    return 0;
}
