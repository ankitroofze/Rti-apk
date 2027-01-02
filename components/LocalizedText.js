import React, { forwardRef } from 'react';
import { Text as NativeText, TextInput as NativeInput } from 'react-native';
import { useAutoT, translateChildren } from '../contexts/LanguageContext';

export const Text = forwardRef(function LocalizedText({ translate, children, accessibilityLabel, ...props }, ref) {
  const tr = useAutoT();
  return (
    <NativeText {...props} ref={ref} accessibilityLabel={translate === false ? accessibilityLabel : tr(accessibilityLabel)}>
      {translate === false ? children : translateChildren(children)}
    </NativeText>
  );
});

export const TextInput = forwardRef(function LocalizedInput({ translate, placeholder, accessibilityLabel, ...props }, ref) {
  const tr = useAutoT();
  return (
    <NativeInput {...props} ref={ref}
      placeholder={translate === false ? placeholder : tr(placeholder)}
      accessibilityLabel={translate === false ? accessibilityLabel : tr(accessibilityLabel)}
    />
  );
});

TextInput.State = NativeInput.State;
