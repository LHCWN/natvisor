#include <glm/ext/vector_bool1.hpp>
#include <glm/ext/vector_bool2.hpp>
#include <glm/ext/vector_bool3.hpp>
#include <glm/ext/vector_bool4.hpp>

extern constexpr glm::bvec1 bool_vector1{true};
extern constexpr glm::bvec2 bool_vector2{false, true};
extern constexpr glm::bvec3 bool_vector3{true, false, true};
extern constexpr glm::bvec4 bool_vector4{false, true, false, true};

extern "C" [[gnu::noinline]] void natvisor_stop() {
    volatile bool keep = bool_vector1.x && bool_vector2.y && bool_vector3.z && bool_vector4.w;
    (void)keep;
}

int main() {
    natvisor_stop();
    return 0;
}
