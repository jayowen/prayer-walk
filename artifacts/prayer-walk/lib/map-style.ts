// Dark Google Maps style for Android, so the map matches the app's dark theme
// (iOS uses Apple Maps' mutedStandard in dark mode instead). Ignored on iOS.
export const ANDROID_DARK_MAP_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#242428' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#9A9AA0' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#212125' }] },
  { featureType: 'administrative', elementType: 'geometry', stylers: [{ color: '#3A3A40' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ visibility: 'on' }, { color: '#26302A' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#36363C' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#2C2C31' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#45454C' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#17171B' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#5C5C63' }] },
];
