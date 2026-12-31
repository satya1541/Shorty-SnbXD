import { useWindowDimensions } from 'react-native';

export const TABLET_BREAKPOINT = 600;
export const LARGE_TABLET_BREAKPOINT = 900;
export const TWO_PANE_BREAKPOINT = 768;

export interface TabletLayout {
  isTablet: boolean;
  isLargeTablet: boolean;
  isLandscape: boolean;
  isTwoPane: boolean;
  width: number;
  height: number;
  contentMaxWidth: number | undefined;
  modalMaxWidth: number | undefined;
  horizontalPadding: number;
  numColumns: number;
}

export function useTabletLayout(): TabletLayout {
  const { width, height } = useWindowDimensions();
  const isTablet = width >= TABLET_BREAKPOINT;
  const isLargeTablet = width >= LARGE_TABLET_BREAKPOINT;
  const isLandscape = width > height;
  const isTwoPane = width >= TWO_PANE_BREAKPOINT;

  if (!isTablet) {
    return {
      isTablet: false,
      isLargeTablet: false,
      isLandscape,
      isTwoPane: false,
      width,
      height,
      contentMaxWidth: undefined,
      modalMaxWidth: undefined,
      horizontalPadding: 16,
      numColumns: 2,
    };
  }

  return {
    isTablet: true,
    isLargeTablet,
    isLandscape,
    isTwoPane,
    width,
    height,
    contentMaxWidth: isLargeTablet ? 1160 : 880,
    modalMaxWidth: isLargeTablet ? 640 : 540,
    horizontalPadding: isLargeTablet ? 32 : 24,
    numColumns: isLargeTablet ? 4 : 3,
  };
}
