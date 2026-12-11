// Native platforms: re-export react-native-maps directly.
// Web resolves ./index.web.tsx instead (react-native-maps has no web support).
export { default, Polygon, Polyline, Marker, Circle } from 'react-native-maps';
export type { Region } from 'react-native-maps';
