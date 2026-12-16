#include <glm/ext/vector_bool1.hpp>
#include <glm/ext/vector_bool2.hpp>
#include <glm/ext/vector_bool3.hpp>
#include <glm/ext/vector_bool4.hpp>
#include <glm/ext/vector_double1.hpp>
#include <glm/ext/vector_float1.hpp>
#include <glm/ext/vector_int1.hpp>

extern constexpr glm::bvec1 bool_vector1{true};
extern constexpr glm::bvec2 bool_vector2{false, true};
extern constexpr glm::bvec3 bool_vector3{true, false, true};
extern constexpr glm::bvec4 bool_vector4{false, true, false, true};
extern constexpr glm::vec1 float_vector1{0.123456789f};
extern constexpr glm::dvec1 double_vector1{0.123456789012345};
extern constexpr glm::ivec1 int_vector1{42};

extern "C" [[gnu::noinline]] void natvisor_stop() {
    volatile bool keep = bool_vector1.x && bool_vector2.y && bool_vector3.z && bool_vector4.w &&
        float_vector1.x > 0.0f && double_vector1.x > 0.0 && int_vector1.x == 42;
    (void)keep;
}

int main() {
    natvisor_stop();
    return 0;
}
