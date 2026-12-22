---
name: create-icon
description: Design, compare, or implement a custom Phosphor-compatible SVG icon for the Vescape React Native app. Use for missing glyphs, icon families, optical sizing, and adding custom icons to the Components gallery.
---

# Create a Vescape icon

## Start with the actual slot

- Read the Icons and Colors sections of `docs/agents/react.md`. Find the call site and the component that sets the icon size, weight, tint and container. Check the installed Phosphor set before drawing a replacement.
- Inspect comparable SVGs in `node_modules/@phosphor-icons/core/assets/<weight>/`. Follow the visible geometry, including negative space. A path can have rounded outer corners and flat cuts where a line crosses it. Inspect exactly which edges touch.
- Use `vescape-prototype` for exploration. For a prototype-only request, stop before editing product code. Preserve the last chosen design as a control. When a screenshot shows a selected option, carry that selection forward.
- Show a close-up and actual-size samples in the real layout alongside the neighboring icons. Keep scale, weight and tint identical when comparing geometry. For directional icons, try level and mirrored angles. Compare small sizes, light and dark backgrounds, and muted and active states.

## Match the rendered weight before presenting

Phosphor uses a 256-unit square. Start with 8, 12, 16 and 24 units for thin through bold, then inspect the reference. For outlined paths, measure the distance between contours. Regular and duotone usually share an outline. Duotone uses a secondary fill at 20% by default. Draw fill separately, preserving identifying holes.

A wide silhouette can look small in a square. If you enlarge it, recalculate the stroke **and** the gaps. Use logical layout units, independent of screenshot density.

- Rendered stroke = SVG stroke × icon size / 256.
- Target SVG stroke = neighbor's rendered stroke × 256 / new icon size.
- In `OnewheelIcon`, a 28-unit phone with a 16-unit outline renders at 1.75. A 40-unit board therefore uses 11.2. The 1-unit clear gap uses 6.4 SVG units measured from the outside of the rail stroke. These values belong to this particular pairing.

For tight details, inspect bold separately. Open the spacing or reduce the stroke if slots close. Keep center dots distinct from the outline. For flat parallel cuts, intersect both edges of an arc with the cut line, then close the contour. A round cap extends beyond its endpoint. A butt cap alone follows the tangent and may give the wrong angle.

## Implement and verify

- Follow `src/components/icons/OnewheelIcon.tsx`. Export a named `…Icon` typed as Phosphor's `Icon`, using public `IconContext` defaults and `react-native-svg`. Honor explicit size, weight, color, duotone color/opacity including zero, mirroring, style, test ID and accessibility props. Keep geometry independent of theme and avoid private package imports.
- Support thin, light, regular, bold, fill and duotone. Keep icon-specific sizing at the usage site. Replace only the intended semantic use of a placeholder.
- Add a named `ShowcaseCard` with `IconSamples` in `src/app/settings/components/icons.tsx`. Add its exact name and search terms under Icons in `src/screens/showcase/showcaseCatalog.ts`. Reuse an existing live component preview for context when available.
- Follow the repo's theme and verification rules. Run `bun test src/screens/showcase/showcaseCatalog.test.ts`. Confirm the dev client is attached to this checkout's Metro before inspecting `vescape://settings/components/icons`. Check the smallest supported size and actual production size, the six weights, color changes, and the original use site. Report any unverified states.
