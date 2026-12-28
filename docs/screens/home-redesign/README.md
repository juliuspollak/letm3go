# Home redesign screenshots

## Home header Play button

These iOS Simulator viewport captures use the production Home components with five expanded activities, four friends and two unread notifications. Each pair shows the top of Home and the bottom of the same scrollable page. The theme was changed through the Home header toggle.

| iPhone | Theme | Expanded at top | Scrolled to bottom |
| --- | --- | --- | --- |
| 13 Pro Max | Light | [Viewport](header-play/iphone-13-max-light-expanded.png) | [Viewport](header-play/iphone-13-max-light-scrolled.png) |
| 13 Pro Max | Dark | [Viewport](header-play/iphone-13-max-dark-expanded.png) | [Viewport](header-play/iphone-13-max-dark-scrolled.png) |
| 13 mini | Light | [Viewport](header-play/iphone-13-mini-light-expanded.png) | [Viewport](header-play/iphone-13-mini-light-scrolled.png) |
| 13 mini | Dark | [Viewport](header-play/iphone-13-mini-dark-expanded.png) | [Viewport](header-play/iphone-13-mini-dark-scrolled.png) |

## Previous compact Home layout

[Unscrolled iPhone 13 Pro Max viewport](compact/iphone-13-pro-max.png) captured from the app’s WKWebView in the iOS 26.5 simulator. The production Home components used fixture data for one activity and four friends. The simulator supplied the status bar, 47 pt top inset and 34 pt bottom inset.

At 428 × 926 logical points the document height was 926 and the scroll offset was zero. Frost Siege ended at y=736 and the fixed navigation began at y=832, leaving 96 pt clear. All four rendered caption text ranges fit within their caption boxes. The daily summary measured 137 pt, its activity row 46 pt, and the four avatar rings 88 pt each.

## Earlier redesign captures

These captures render the production `App` and `src/styles.css` at the requested logical viewport sizes (`428 × 926` for iPhone 13 Pro Max and `390 × 844` for a smaller iPhone). The fixture only supplies representative people, locations, timestamps, activity rows and notification count; production navigation, refresh, bubble and activity components are used unchanged from the app.

- `before/` is the same fixture rendered against `main` before the redesign.
- `after/` is the redesigned Home in light and dark mode, including the scrolled view showing the Frost Siege entry.
- Additional after-state captures cover empty activities, no people, per-person refresh failure, recording and paused recording.

The browser captures use the logical viewport without drawing an iOS status bar; the real app continues to apply the existing `env(safe-area-inset-*)` padding for the status bar and home indicator.
