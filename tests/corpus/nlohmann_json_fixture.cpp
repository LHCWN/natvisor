#include <nlohmann/json.hpp>

nlohmann::json json_null = nullptr;
nlohmann::json json_bool = true;
nlohmann::json json_integer = nlohmann::json::number_integer_t{-42};

extern "C" [[gnu::noinline]] void natvisor_stop() {
    volatile bool keep = json_null.is_null() && json_bool.is_boolean() && json_integer.is_number_integer();
    (void)keep;
}

int main() {
    natvisor_stop();
    return 0;
}
