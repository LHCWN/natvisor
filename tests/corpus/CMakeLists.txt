cmake_minimum_required(VERSION 3.20)
project(natvisor_corpus LANGUAGES CXX)

if(NATVISOR_CORPUS_PROJECT STREQUAL "glm")
  add_executable(natvisor_fixture glm_fixture.cpp)
  target_include_directories(natvisor_fixture PRIVATE "${NATVISOR_CORPUS_CHECKOUT}")
elseif(NATVISOR_CORPUS_PROJECT STREQUAL "nlohmann-json")
  add_executable(natvisor_fixture nlohmann_json_fixture.cpp)
  target_include_directories(natvisor_fixture PRIVATE "${NATVISOR_CORPUS_CHECKOUT}/include")
elseif(NATVISOR_CORPUS_PROJECT STREQUAL "llvm")
  add_executable(natvisor_fixture llvm_fixture.cpp)
  target_include_directories(natvisor_fixture PRIVATE "${NATVISOR_CORPUS_CHECKOUT}/llvm/include" "${LLVM_BUILD}/include")
  target_link_libraries(natvisor_fixture PRIVATE
    "${LLVM_BUILD}/lib/libLLVMCore.a"
    "${LLVM_BUILD}/lib/libLLVMRemarks.a"
    "${LLVM_BUILD}/lib/libLLVMBitstreamReader.a"
    "${LLVM_BUILD}/lib/libLLVMOption.a"
    "${LLVM_BUILD}/lib/libLLVMBinaryFormat.a"
    "${LLVM_BUILD}/lib/libLLVMTargetParser.a"
    "${LLVM_BUILD}/lib/libLLVMSupport.a"
    "${LLVM_BUILD}/lib/libLLVMDemangle.a")
elseif(NATVISOR_CORPUS_PROJECT STREQUAL "clang")
  add_executable(natvisor_fixture clang_fixture.cpp)
  target_include_directories(natvisor_fixture PRIVATE "${NATVISOR_CORPUS_CHECKOUT}/clang/include")
elseif(NATVISOR_CORPUS_PROJECT STREQUAL "microsoft-stl")
  add_executable(natvisor_fixture msvc_fixture.cpp)
  if(MSVC)
    target_include_directories(natvisor_fixture PRIVATE "${NATVISOR_CORPUS_CHECKOUT}/stl/inc")
  endif()
else()
  message(FATAL_ERROR "Unknown corpus fixture: ${NATVISOR_CORPUS_PROJECT}")
endif()

target_compile_features(natvisor_fixture PRIVATE cxx_std_17)
if(MSVC)
  target_compile_options(natvisor_fixture PRIVATE /Od /Zi /D_ITERATOR_DEBUG_LEVEL=2)
  target_link_options(natvisor_fixture PRIVATE /DEBUG)
  set_property(TARGET natvisor_fixture PROPERTY MSVC_RUNTIME_LIBRARY "MultiThreadedDebug")
else()
  target_compile_options(natvisor_fixture PRIVATE -O0 -g -gdwarf-4)
  if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    target_compile_options(natvisor_fixture PRIVATE -fno-pie)
    target_link_options(natvisor_fixture PRIVATE -no-pie)
  endif()
endif()
