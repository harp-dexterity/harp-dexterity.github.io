// Goal modes of the comparison pages: [label, worker "spin" message]. A spinning goal starts turning,
// at 0.5 rad/s, once the object first reaches it.
export const GOAL_MODES = [
  ["Random poses, one after another", { type: "spin", speed: 0, axisEveryS: 0 }],
  ["Spinning goal, one random axis", { type: "spin", speed: 0.5, axisEveryS: 0 }],
  ["Spinning goal, new random axis every 2 s", { type: "spin", speed: 0.5, axisEveryS: 2 }],
];
export function goalModeSelect(select, apply) {
  select.innerHTML = GOAL_MODES.map(([label], i) => `<option value="${i}">${label}</option>`).join("");
  select.onchange = () => apply(GOAL_MODES[+select.value][1], +select.value > 0);
}
