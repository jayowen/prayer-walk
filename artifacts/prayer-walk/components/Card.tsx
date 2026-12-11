import React from 'react';
import { View, StyleSheet, ViewProps } from 'react-native';
import { useColors } from '@/hooks/useColors';

interface CardProps extends ViewProps {
  variant?: 'default' | 'elevated';
}

export function Card({ style, variant = 'default', ...props }: CardProps) {
  const colors = useColors();

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.card,
          borderRadius: colors.radius.card,
        },
        variant === 'elevated' && styles.elevated,
        style,
      ]}
      {...props}
    />
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 16,
    overflow: 'hidden',
  },
  elevated: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
  },
});
