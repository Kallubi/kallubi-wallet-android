import { Redirect } from 'expo-router';
import OfflineScreen from '@/features/offline/OfflineScreen';
import { offlineEnabled } from '@/config/features';

// 1.0.5: Offline-Signer hidden in this release (build switch FEATURES.OFFLINE); a direct link leads back to the start screen
export default function OfflineRoute() {
  if (!offlineEnabled()) return <Redirect href="/" />;
  return <OfflineScreen />;
}
