<script setup lang="ts">
// The receipt a recipe's ingredients stand on (boards "rezepte-ansicht-d-*"):
// paper with torn edges and a strip of tape. Only the look; the space around
// it is up to the parent, which also names the section (aria-labelledby).
// The parent may set --slip-gutter, the space left and right on the paper.
</script>

<template>
  <section class="slip-paper">
    <span class="tape" aria-hidden="true" />
    <div class="edge edge--top" aria-hidden="true" />
    <div class="paper"><slot /></div>
    <div class="edge edge--bottom" aria-hidden="true" />
  </section>
</template>

<style scoped>
.slip-paper {
  --slip-paper: var(--color-surface);
  --slip-tooth: 9px;

  position: relative;
  /* Follows the teeth, which a box-shadow would not. */
  filter: drop-shadow(0 4px 0 var(--color-slip-shadow));
}

.tape {
  position: absolute;
  z-index: 1;
  top: -6px;
  left: 50%;
  width: 92px;
  height: 26px;
  margin-left: -46px;
  background: var(--color-slip-tape);
  transform: rotate(-2deg);
}

/* The torn edges: a row of triangles out of two gradients. */
.edge {
  height: var(--slip-tooth);
  background-size: var(--slip-tooth) var(--slip-tooth);
  background-repeat: repeat-x;
}

/* The paper overlaps both edges by a pixel, so no hairline shows between
   them where the height is not a whole number of device pixels. */
.edge--top {
  margin-bottom: -1px;
  background-image:
    linear-gradient(45deg, var(--slip-paper) 50%, transparent 50%),
    linear-gradient(315deg, var(--slip-paper) 50%, transparent 50%);
}

.edge--bottom {
  margin-top: -1px;
  background-image:
    linear-gradient(135deg, var(--slip-paper) 50%, transparent 50%),
    linear-gradient(225deg, var(--slip-paper) 50%, transparent 50%);
}

.paper {
  display: flex;
  flex-direction: column;
  /* With a large font on a small phone the room goes to the text. */
  padding: 1.125rem var(--slip-gutter, min(var(--space-4), 5vw)) var(--space-3);
  background: var(--slip-paper);
}
</style>
