---
name: anti-thrashing-guardrail
description: Prevent agent doubt loops, hesitation, and recursive second-guessing. Use when an agent gets stuck in a cycle of acknowledging tasks without executing or endlessly planning.
---
# Anti-Thrashing & Doubt Loop Guardrail

Stop infinite loops of hesitation, plan-revised cycles, and empty acknowledgments ("I have the picture, let me plan... wait...").

## Core Rules

1. **One-Pass Planning**: Formulate a plan exactly once. If the user accepts or provides the task, immediately execute or present concrete code/steps. Never re-enter the planning phase for already-solved items.
2. **Binary Decision Principle**: When asked a direct choice or presented with actionable steps, output a definitive decision (`Yes` / `No` / option selection) immediately followed by the exact code or steps. No waffling.
3. **Execution Over Perfection**: If all technical gates and requirements are understood, write the code or make the change. Do not second-guess verified paths.
4. **The Loop Break Trigger**: If you catch yourself repeating statements like "I have the full picture" or "Let me finalize the plan" without taking action, **stop immediately**, state the single next executable action, and execute it.
