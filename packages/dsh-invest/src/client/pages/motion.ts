/**
 * Motion 的唯一入口（Task 5）。
 *
 * 只在这里 re-export `motion/react` 的五个符号：core 的 PageStackView 用
 * `AnimatePresence`/`motion`/`useReducedMotion`，home 的卡片与页面用 `layoutId`
 * 做共享元素。home 的 client bundle 把 `dsh-invest/client` 设为 external，运行时
 * 复用这一份 —— 两包各打一份 Motion 会让同一次共享元素动画出现两个投影树。
 *
 * @module dsh-invest/client/pages/motion
 */

export {
  AnimatePresence,
  LayoutGroup,
  MotionConfig,
  motion,
  useReducedMotion,
} from 'motion/react';
