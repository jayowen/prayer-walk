// Web fallback for react-native-maps: a calm dark placeholder that keeps the
// layout intact. The real map experience is native-only.
import React, { forwardRef } from 'react';
import { StyleSheet, Text, View, type ViewProps } from 'react-native';

export interface Region {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

type AnyProps = ViewProps & Record<string, unknown>;

const MapView = forwardRef<View, AnyProps>(function MapView(
  { style, children, ...rest }: AnyProps,
  ref,
) {
  return (
    <View ref={ref} style={[styles.map, style]} {...rest}>
      <View style={styles.badge}>
        <Text style={styles.badgeText}>
          Map preview is available on iOS and Android
        </Text>
      </View>
    </View>
  );
});

// Attach no-op imperative methods the app may call.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(MapView as any).defaultProps = {};

export default MapView;

export function Polygon(_props: Record<string, unknown>) {
  return null;
}
export function Polyline(_props: Record<string, unknown>) {
  return null;
}
export function Circle(_props: Record<string, unknown>) {
  return null;
}
export function Marker(_props: Record<string, unknown>) {
  return null;
}

const styles = StyleSheet.create({
  map: {
    backgroundColor: '#1A1A1E',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  badge: {
    backgroundColor: '#2C2C31',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#414042',
  },
  badgeText: {
    color: '#8E8E93',
    fontSize: 13,
  },
});
