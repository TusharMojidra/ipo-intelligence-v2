import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { AppColors } from '../theme';

export function sanitizeNumericText(raw: string): string {
  const hasLeadingMinus = raw.startsWith('-');
  let body = raw.replace(/[^0-9.]/g, '');
  const dotParts = body.split('.');
  if (dotParts.length > 2) {
    body = `${dotParts[0]}.${dotParts.slice(1).join('')}`;
  }
  const cleaned = (hasLeadingMinus ? '-' : '') + body;
  if (cleaned === '' || cleaned === '-' || cleaned === '0') return cleaned;
  if (cleaned.startsWith('0') && cleaned.length > 1 && cleaned[1] !== '.') {
    return cleaned.replace(/^0+/, '') || '0';
  }
  return cleaned;
}

interface NumBoxProps {
  label: string;
  value: number;
  onChange: (num: number) => void;
  colors: AppColors;
  suffix?: string;
  allowNegative?: boolean;
}

export const NumBox: React.FC<NumBoxProps> = ({
  label,
  value,
  onChange,
  colors,
  suffix,
  allowNegative = false,
}) => {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);

  const handleChange = (raw: string) => {
    const cleaned = sanitizeNumericText(allowNegative ? raw : raw.replace(/-/g, ''));
    setText(cleaned);
    const parsed = parseFloat(cleaned);
    if (!Number.isNaN(parsed)) onChange(parsed);
    else if (cleaned === '') onChange(0);
  };

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: colors.textMuted }]} numberOfLines={1}>
        {label}
      </Text>
      <View
        style={[
          styles.box,
          {
            backgroundColor: colors.inputBg,
            borderColor: focused ? colors.accent : colors.border,
          },
        ]}
      >
        <TextInput
          value={text}
          onChangeText={handleChange}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setText(String(value));
          }}
          keyboardType={allowNegative ? 'numbers-and-punctuation' : 'decimal-pad'}
          returnKeyType="done"
          style={[styles.input, { color: colors.text }]}
          placeholderTextColor={colors.textMuted}
        />
        {suffix ? <Text style={[styles.suffix, { color: colors.textMuted }]}>{suffix}</Text> : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { flex: 1, minWidth: 120 },
  label: { fontSize: 12, fontWeight: '600', marginBottom: 6 },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 46,
  },
  input: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    paddingVertical: 0,
  },
  suffix: { fontSize: 12, fontWeight: '600', marginLeft: 6 },
});
