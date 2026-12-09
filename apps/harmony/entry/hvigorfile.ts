import { hapTasks } from '@ohos/hvigor-ohos-plugin';

export default {
  system: hapTasks,  /* Built-in plugin of Hvigor. It cannot be modified. */
  plugins: []        /* 纯原生 ArkTS 壳，无 Rust/cargo 钩子 */
}
