import React from 'react';
import { Modal as RNModal, View, StyleSheet, Pressable } from 'react-native';
import { useColors } from '@/hooks/useColors';

interface ModalProps {
  visible: boolean;
  onClose?: () => void;
  children: React.ReactNode;
}

export function Modal({ visible, onClose, children }: ModalProps) {
  const colors = useColors();

  return (
    <RNModal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        {/* Tapping outside closes the modal for sighted users. VoiceOver users
            close it with the modal's own buttons or the escape gesture
            (onAccessibilityEscape / onRequestClose), so the backdrop is
            hidden from the accessibility tree instead of being announced
            as a button that may do nothing. */}
        <Pressable
          style={styles.backdrop}
          onPress={onClose}
          disabled={!onClose}
          accessible={false}
          importantForAccessibility="no"
        />
        <View
          style={[styles.content, { backgroundColor: colors.card, borderRadius: colors.radius.sheet }]}
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
        >
          {children}
        </View>
      </View>
    </RNModal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  content: {
    width: '100%',
    maxWidth: 400,
    padding: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 8,
  },
});
