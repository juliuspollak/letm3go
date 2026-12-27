# Home redesign screenshots

These captures render the production `App` and `src/styles.css` at the requested logical viewport sizes (`428 × 926` for iPhone 13 Pro Max and `390 × 844` for a smaller iPhone). The fixture only supplies representative people, locations, timestamps, activity rows and notification count; production navigation, refresh, bubble and activity components are used unchanged from the app.

- `before/` is the same fixture rendered against `main` before the redesign.
- `after/` is the redesigned Home in light and dark mode, including the scrolled view showing the Frost Siege entry.
- Additional after-state captures cover empty activities, no people, per-person refresh failure, recording and paused recording.

The browser captures use the logical viewport without drawing an iOS status bar; the real app continues to apply the existing `env(safe-area-inset-*)` padding for the status bar and home indicator.
