import { useWindowDimensions } from 'react-native';

/**
 * Responsive helpers – the old screens used fixed paddings and font
 * sizes everywhere and no SafeAreaProvider, so small Android phones
 * (320–360dp wide) overflowed the 3-stat banners, iOS home-indicator /
 * notch areas were not respected, and tablets got phone-width layouts
 * stretched to full width.
 *
 * Rules:
 *  - Scale from a 375dp baseline, clamped so text never shrinks below
 *    0.9x (readability) or grows beyond 1.15x on phones.
 *  - Tablets (>= 768dp) use a centred content column, not full width.
 *  - Safe areas are handled by SafeAreaProvider in _layout.tsx plus
 *    the tab bar's built-in insets; screens should use contentPadding
 *    for horizontal padding so narrow phones get 12dp, not 20dp.
 */
export function useResponsive() {
  const { width } = useWindowDimensions();
  const isSmallPhone = width < 360;
  const isTablet = width >= 768;
  const scale = Math.min(Math.max(width / 375, 0.9), isTablet ? 1.15 : 1.1);
  return {
    width,
    isSmallPhone,
    isTablet,
    /** Scale a font size for the current width. */
    font: (size: number) => Math.round(size * scale),
    /** Horizontal content padding: tighter on small phones. */
    contentPadding: isSmallPhone ? 12 : isTablet ? 24 : 16,
    /** Max content width on tablets; undefined (full width) on phones. */
    contentMaxWidth: isTablet ? 640 : undefined,
    /** Banner padding that does not overflow on 320dp phones. */
    bannerPadding: isSmallPhone ? 12 : 20,
  };
}

/** Non-hook version for StyleSheet-adjacent code that already has width. */
export function responsiveForWidth(width: number) {
  const isSmallPhone = width < 360;
  const isTablet = width >= 768;
  const scale = Math.min(Math.max(width / 375, 0.9), isTablet ? 1.15 : 1.1);
  return { isSmallPhone, isTablet, scale };
}
