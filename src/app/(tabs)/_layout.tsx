import { Tabs } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Tab bar: on iOS the home-indicator inset must be respected (the old
// fixed style could sit under it), on Android a taller bar keeps the
// 4 labels tappable on small phones. SafeAreaProvider in _layout.tsx
// supplies the insets; without it insets were 0 on both platforms.
export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const options = {
    headerStyle:            { backgroundColor: '#0F172A' },
    headerTintColor:        '#F8FAFC',
    tabBarStyle:            {
      backgroundColor: '#111827',
      borderTopColor: '#243044',
      height: 60 + Math.max(insets.bottom, Platform.OS === 'ios' ? 8 : 0),
      paddingBottom: Math.max(insets.bottom, Platform.OS === 'ios' ? 8 : 4),
      paddingTop: 4,
    },
    tabBarLabelStyle:       { fontSize: 11 },
    tabBarActiveTintColor:  '#10B981',
    tabBarInactiveTintColor:'#94A3B8',
  };
  return (
    <Tabs screenOptions={options}>
      {/* ── Tab 1: Home (Home & Personal pillar + global view) ── */}
      <Tabs.Screen
        name="index"
        options={{
          title: 'HisabKitab',
          tabBarLabel: 'Home',
          tabBarIcon: ({ color, size }) => <MaterialIcons name="home" size={size} color={color} />,
        }}
      />

      {/* ── Tab 2: Share / Sync ── */}
      <Tabs.Screen
        name="share"
        options={{
          title: 'Share Ledger',
          tabBarLabel: 'Share',
          tabBarIcon: ({ color, size }) => <MaterialIcons name="share" size={size} color={color} />,
        }}
      />

      {/* ── Tab 3: Smart Reports ── */}
      <Tabs.Screen
        name="reports"
        options={{
          title: 'Smart Reports',
          tabBarLabel: 'Reports',
          tabBarIcon: ({ color, size }) => <MaterialIcons name="assessment" size={size} color={color} />,
        }}
      />

      {/* ── Tab 4: More (Settings + relocated pillars: Crops, Business, Capital) ── */}
      <Tabs.Screen
        name="more"
        options={{
          title: 'More',
          tabBarLabel: 'More',
          tabBarIcon: ({ color, size }) => <MaterialIcons name="more-horiz" size={size} color={color} />,
        }}
      />

      {/* ── Relocated screens: still registered as routes but hidden from the tab bar ── */}
      <Tabs.Screen
        name="crops"
        options={{
          title: 'Agriculture',
          href: null,  // hides from tab bar; route still navigable via router.push('/(tabs)/crops')
        }}
      />
      <Tabs.Screen
        name="business"
        options={{
          title: 'Business Ledger',
          href: null,
        }}
      />
      <Tabs.Screen
        name="capital"
        options={{
          title: 'Capital Pools',
          href: null,
        }}
      />
    </Tabs>
  );
}
