#include <glm/ext/matrix_float2x2.hpp>
#include <glm/ext/quaternion_float.hpp>
#include <glm/ext/vector_bool1.hpp>
#include <glm/ext/vector_bool2.hpp>
#include <glm/ext/vector_bool3.hpp>
#include <glm/ext/vector_bool4.hpp>
#include <glm/ext/vector_double1.hpp>
#include <glm/ext/vector_double2.hpp>
#include <glm/ext/vector_float1.hpp>
#include <glm/ext/vector_float2.hpp>
#include <glm/ext/vector_float3.hpp>
#include <glm/ext/vector_int1.hpp>

extern constexpr glm::bvec1 bool_vector1{true};
extern constexpr glm::bvec2 bool_vector2{false, true};
extern constexpr glm::bvec3 bool_vector3{true, false, true};
extern constexpr glm::bvec4 bool_vector4{false, true, false, true};
extern constexpr glm::vec1 float_vector1{0.123456789f};
extern constexpr glm::dvec1 double_vector1{0.123456789012345};
extern constexpr glm::ivec1 int_vector1{42};
extern constexpr glm::vec2 float_vector2{3.0f, 4.0f};
extern constexpr glm::vec2 float_vector2_zero{0.0f, 0.0f};
extern constexpr glm::vec3 float_vector3{1.0f, 0.5f, 0.25f};
extern constexpr glm::dvec2 double_vector2{3.0, 4.0};
extern constexpr glm::quat float_quaternion{1.0f, 2.0f, 3.0f, 4.0f};
extern constexpr glm::mat2 float_matrix{glm::vec2{1.0f, 3.0f}, glm::vec2{2.0f, 4.0f}};

extern "C" [[gnu::noinline]] void natvisor_stop() {
    volatile bool keep = bool_vector1.x && bool_vector2.y && bool_vector3.z && bool_vector4.w &&
        float_vector1.x > 0.0f && double_vector1.x > 0.0 && int_vector1.x == 42 &&
        float_vector2.x == 3.0f && float_vector2_zero.y == 0.0f && float_vector3.z == 0.25f &&
        double_vector2.y == 4.0 && float_quaternion.w == 4.0f && float_matrix[0].x == 1.0f;
    (void)keep;
}

int main() {
    natvisor_stop();
    return 0;
}
