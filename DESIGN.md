---
name: SEED Malaysia Sales Dashboard
description: An early-warning panel for a distributor sales team — calm when the numbers are fine, unmistakable when they aren't.
colors:
  signal-orange: "#E8633B"
  status-ahead: "#34D399"
  status-watch: "#F59E0B"
  status-behind: "#F87171"
  status-info: "#3B82F6"
  status-ahead-light: "#157452"
  status-watch-light: "#8F5B04"
  status-behind-light: "#D00606"
  status-info-light: "#065BE8"
  signal-orange-light: "#BC3811"
  series-alan-dark: "#E28B59"
  series-dino-dark: "#6890CD"
  series-khen-dark: "#4DEDE0"
  series-sakinah-dark: "#9A3DF0"
  series-simon-dark: "#E0D046"
  series-seed-dark: "#D42F71"
  series-alan-light: "#D56210"
  series-dino-light: "#1832C6"
  series-khen-light: "#28946A"
  series-sakinah-light: "#BC56DB"
  series-simon-light: "#5C5410"
  series-seed-light: "#7C1968"
  category-japan-dark: "#5EC8C4"
  category-spain-dark: "#E4B363"
  category-taiwan-dark: "#8C9EFF"
  category-ultravision-dark: "#7DD87D"
  category-wohlk-dark: "#E07BA8"
  category-other-dark: "#9AA7B8"
  category-japan-light: "#0F6F6B"
  category-spain-light: "#7A5104"
  category-taiwan-light: "#3B48B8"
  category-ultravision-light: "#2C6E31"
  category-wohlk-light: "#A02A5E"
  category-other-light: "#44525F"
  slate-bg: "#0F172A"
  slate-ink: "#F1F5F9"
  crisp-bg: "#DCE9F7"
  crisp-ink: "#0F172A"
typography:
  display:
    fontFamily: "Inter, DM Sans, system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.5px"
  headline:
    fontFamily: "Inter, DM Sans, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.3px"
  title:
    fontFamily: "Inter, DM Sans, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "normal"
  body:
    fontFamily: "Inter, DM Sans, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 450
    lineHeight: 1.6
    letterSpacing: "normal"
  label:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "1.5px"
  metric:
    fontFamily: "Space Mono, monospace"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "normal"
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "12px"
  card: "14px"
  pill: "20px"
  full: "50%"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  xxl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.signal-orange}"
    textColor: "#FFFFFF"
    rounded: "{rounded.md}"
    padding: "10px 22px"
    typography: "{typography.body}"
  button-primary-disabled:
    backgroundColor: "rgba(232,99,59,0.5)"
    textColor: "#FFFFFF"
    rounded: "{rounded.md}"
    padding: "10px 22px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.status-info}"
    rounded: "{rounded.sm}"
    padding: "5px 10px"
  tab:
    backgroundColor: "transparent"
    textColor: "rgba(var(--tint),0.5)"
    rounded: "{rounded.md}"
    padding: "8px 18px"
  tab-active:
    backgroundColor: "rgba(232,99,59,0.15)"
    textColor: "{colors.signal-orange}"
    rounded: "{rounded.md}"
    padding: "8px 18px"
  pill:
    backgroundColor: "rgba(var(--tint),0.05)"
    textColor: "rgba(var(--tint),0.5)"
    rounded: "{rounded.pill}"
    padding: "6px 16px"
  pill-active:
    backgroundColor: "{colors.signal-orange}"
    textColor: "#FFFFFF"
    rounded: "{rounded.pill}"
    padding: "6px 16px"
  card:
    backgroundColor: "rgba(var(--tint),0.02)"
    textColor: "var(--text)"
    rounded: "{rounded.card}"
    padding: "20px"
  kpi:
    backgroundColor: "rgba(var(--tint),0.03)"
    textColor: "var(--text)"
    rounded: "{rounded.xl}"
    padding: "20px 24px"
  input:
    backgroundColor: "rgba(var(--tint),0.04)"
    textColor: "var(--text)"
    rounded: "{rounded.md}"
    padding: "10px 14px"
---

# Design System: SEED Malaysia Sales Dashboard

<!-- impeccable:design-map -->
Name: SEED Malaysia Sales Dashboard
Colors: primary: signal-orange #E8633B; secondary: status-ahead #34D399; tertiary: series-alan-dark #E28B59; neutral: slate-bg #0F172A; primary: signal-orange-light #BC3811 (+33 more in the sidecar)
Fonts: Inter (display, headline, title, body); DM Sans (label); Space Mono (metric)
Spacing: xs 4px, sm 8px, md 12px, lg 16px, xl 20px, xxl 24px
Radius: xs 4px, sm 6px, md 8px, lg 10px, xl 12px, card 14px, pill 20px, full 50%
North Star: "The Early Warning System"
Rules:
- The Signal Rule. Signal Orange appears on no more than 10% of any screen, and only where the user can act or has acted.
- The Two-Palette Rule. Status colours report *how it is going*; series colours identify *which rep*; category colours identify *which product origin*.
- The Daylight Rule. The light mode is not a courtesy.
- The Monospace Figures Rule. Every number a user might compare — currency, percentage, row count, date, size — is set in Space Mono.
- The One Family Rule. Inter carries headings, labels, buttons and body.
- (+1 more)
Elevation:
- Overlay: 0 8px 32px rgba(0,0,0,0.5)
- Dialog: 0 12px 40px rgba(0,0,0,0.5)
- Gateway: 0 20px 60px rgba(0,0,0,0.5)
Don't:
- Don't produce a spreadsheet dump — walls of figures at uniform weight where the reader does the analysis.
- Don't drift toward heavy corporate BI (Power BI, Tableau): filter rails flanking the content, chrome competing with the numbers, or anything requiring training before a rep can read their own figures.
- Don't put a shadow on a resting surface.
- Don't distinguish salespeople by colour alone in a chart.
- Don't hardcode a bright status/series/category hex as foreground text or a chart fill.
- Don't reintroduce a font the interface doesn't use, or inject font `<link>` tags from inside React.
- Don't nest a card inside a card, or reach for a card when a plain section with a heading would do.
- Don't introduce a second sans-serif family.
- Don't add gradients, glass blurs, coloured left-edge stripes, or gradient text anywhere.
- Don't celebrate.
Map: .impeccable/design.json
Map: src/lib/theme.js
Map: scripts/build-impeccable-design.mjs
Map: index.html
Full: .impeccable/design-full.md (read a section when you need its detail)
