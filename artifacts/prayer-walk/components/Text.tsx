import React from 'react';
import { StyleSheet, Text as RNText, TextProps as RNTextProps } from 'react-native';
import { useColors } from '@/hooks/useColors';

interface TextProps extends RNTextProps {
  variant?: 'h1' | 'h2' | 'h3' | 'body' | 'bodySm' | 'caption';
  /**
   * 'accentText' is the accent shade that passes WCAG AA on bg and card.
   * 'accentLight' is kept for older call sites and renders the same text-safe
   * color, because the accentLight token itself is a fill color and usually
   * too dark to read as text.
   */
  color?: 'default' | 'muted' | 'accent' | 'accentLight' | 'accentText';
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
}

export function Text({
  variant = 'body',
  color = 'default',
  weight,
  style,
  ...props
}: TextProps) {
  const colors = useColors();

  const getVariantStyle = () => {
    switch (variant) {
      case 'h1':
        return { fontSize: 32, lineHeight: 40, fontFamily: 'Inter_700Bold' };
      case 'h2':
        return { fontSize: 24, lineHeight: 32, fontFamily: 'Inter_600SemiBold' };
      case 'h3':
        return { fontSize: 20, lineHeight: 28, fontFamily: 'Inter_600SemiBold' };
      case 'body':
        return { fontSize: 16, lineHeight: 24, fontFamily: 'Inter_400Regular' };
      case 'bodySm':
        return { fontSize: 14, lineHeight: 20, fontFamily: 'Inter_400Regular' };
      case 'caption':
        return { fontSize: 12, lineHeight: 16, fontFamily: 'Inter_500Medium' };
    }
  };

  const getColorStyle = () => {
    switch (color) {
      case 'default':
        return { color: colors.text };
      case 'muted':
        return { color: colors.mutedForeground };
      case 'accent':
        return { color: colors.accent };
      case 'accentLight':
      case 'accentText':
        return { color: colors.accentText };
    }
  };

  const getWeightStyle = () => {
    if (!weight) return {};
    switch (weight) {
      case 'regular':
        return { fontFamily: 'Inter_400Regular' };
      case 'medium':
        return { fontFamily: 'Inter_500Medium' };
      case 'semibold':
        return { fontFamily: 'Inter_600SemiBold' };
      case 'bold':
        return { fontFamily: 'Inter_700Bold' };
    }
  };

  return (
    <RNText style={[getVariantStyle(), getColorStyle(), getWeightStyle(), style]} {...props} />
  );
}
