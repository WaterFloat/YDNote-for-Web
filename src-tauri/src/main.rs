// 桌面端入口。移动端/鸿蒙使用 lib.rs 的 mobile_entry_point。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    ynote_wrapper_lib::run();
}
