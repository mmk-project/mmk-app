<script lang="ts">
// One static skyline for both themes. Build compound paths so the forest and the
// stars do not add hundreds of nodes to a clock that updates every second.
function landscape() {
  let seed = 7727
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const stars = Array.from(
    { length: 126 },
    () => 'M' + Math.round(random() * 1160) + ' ' + Math.round(random() * 164) + 'h1',
  ).join('')
  const sparks = Array.from({ length: 23 }, () => {
    const x = Math.round(500 + random() * 595)
    const y = Math.round(random() * 157)
    const r = Math.round(2 + random() * 4)
    return `M${x} ${y - r}l1 ${r - 1} ${r} 1 -${r} 1 -1 ${r - 1} -1 -${r - 1} -${r} -1 ${r} -1Z`
  }).join('')
  const ridges = Array.from({ length: 5 }, (_, z) => {
    const ridge = Array.from({ length: 133 }, (_, i) => {
      const x = Math.round((1160 * i) / 132)
      const noise =
        Math.sin(x * 0.025 + z * 1.65) * 13 +
        Math.sin(x * 0.062 + z * 2.2) * 5 +
        Math.sin(x * 0.013 + z) * 29 +
        random() * 7
      const y =
        126 +
        z * 23 +
        noise * (1 - z * 0.1) +
        26 * Math.exp(-(((x - 801) / 120) ** 2)) -
        Math.max(0, x - 900) * (0.16 + z * 0.029)
      return [x, Math.round(y)] as const
    })
    let path = 'M0 255L' + ridge.join(' ') + 'L1160 255Z'
    if (z >= 2) {
      for (let i = 0; i < 165; i++) {
        const [x, y] = ridge[45 + Math.floor(random() * 87)]!
        const h = Math.round((random() ** 2 + 0.2) * (z === 4 ? 48 : 17))
        const w = Math.round(h * 0.26)
        path += `M${x + Math.round((random() - 0.5) * 13)} ${y - h + 6}l${w} ${h}h-${w * 2}Z`
      }
    }
    return path
  })
  return { stars, sparks, ridges }
}
const vista = landscape()
</script>
<script setup lang="ts">
import { AvatarRoot, AvatarImage } from 'reka-ui'
defineProps<{ icon?: string }>()
</script>
<template>
  <div class="vista absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
    <svg class="absolute inset-0 size-full" viewBox="0 0 1160 250" preserveAspectRatio="none">
      <path :d="vista.stars" stroke="#ffda70" stroke-width="2" opacity=".64" />
      <path :d="vista.sparks" fill="#ffeac2" />
      <path :d="vista.ridges[0]" fill="var(--far)" />
      <path :d="vista.ridges[1]" fill="var(--middle)" />
      <g transform="translate(978,104)" fill="var(--castle)">
        <path
          d="M-66 80V39H-54V20H-57L-49 -1L-41 20H-45V45H-30V19H-35L-22 1L-10 19H-14V31H-4V-12H-8L4 -47L17 -12H13V9H27V-1H24L32 -23L40 -1H37V32H47V13L56 -3L65 13H61V44L82 55V80Z"
        />
        <path d="M4 -46V-67L23 -62L4 -57M-49 0V-15L-35 -10L-49 -6" stroke="var(--castle)" stroke-width="1.2" />
        <path stroke="#fcdd9e" stroke-width="2" d="M-17 38v7m9 -7v7m10 -7v7m9 -7v7m9 -7v7" />
      </g>
      <path :d="vista.ridges[2]" fill="var(--castle)" />
      <path :d="vista.ridges[3]" fill="var(--near)" />
      <path :d="vista.ridges[4]" fill="var(--forest)" />
    </svg>
    <AvatarRoot class="gate absolute rounded-full grid place-items-center">
      <AvatarImage v-if="icon" :src="icon" alt="" class="size-full object-contain brightness-200" />
    </AvatarRoot>
  </div>
</template>
<style scoped>
.vista {
  --sky: #1c1917;
  --ground: #795329;
  --far: #65452e;
  --middle: #503629;
  --castle: #3e3029;
  --near: #2b2420;
  --forest: var(--colors-panel);
  --x: 75%;
  --y: 42%;
  mask-image: linear-gradient(to right, transparent 19%, #000 59%), linear-gradient(black 67%, transparent);
  mask-composite: intersect;
  background:
    radial-gradient(ellipse 17% 60% at var(--x) var(--y), #d4a6ffba, #9551d400),
    linear-gradient(var(--sky), var(--ground));
}
[data-theme='warm'] .vista {
  --sky: #f6e6c4;
  --ground: #fff9ea;
  --far: #ead6b1;
  --middle: #e3c599;
  --castle: #c79e6d;
  --near: #a5805e;
  --forest: #6c5344;
}
.gate {
  top: var(--y);
  left: var(--x);
  translate: -50% -50%;
  height: 44%;
  aspect-ratio: 1;
  background: radial-gradient(circle, #16032d 28%, #8f1ed8 63%, #ffbfff);
  box-shadow:
    0 0 0.25em #ffbcff,
    0 0 0.65em 0.3em #be25ff,
    0 0 1em 0.3em #9f27ff;
}
@container rift (width < 38rem) {
  .vista {
    --x: 82%;
    --y: 44%;
    mask-image: linear-gradient(to right, transparent 30%, #000 77%), linear-gradient(black 67%, transparent);
  }
  .vista svg {
    @apply left-1/5 w-4/5;
  }
  .gate {
    height: min(39%, 10cqw);
  }
}
</style>
