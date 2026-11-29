import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

// Notificações nativas via Expo Push (29/11/2026).
// Com o app aberto, não mostra banner: a mensagem já aparece na tela.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: false,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export type PushPlatform = 'ios' | 'android';
export const pushPlatform: PushPlatform = Platform.OS === 'android' ? 'android' : 'ios';

function easProjectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? (Constants as unknown as { easConfig?: { projectId?: string } }).easConfig?.projectId;
}

/** Pede permissão (só na primeira vez) e devolve o token Expo, ou null se negado/indisponível. */
export async function getExpoPushTokenIfAllowed(): Promise<string | null> {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('mensagens', {
        name: 'Mensagens',
        importance: Notifications.AndroidImportance.MAX,
        sound: 'default',
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      ({ status } = await Notifications.requestPermissionsAsync());
    }
    if (status !== 'granted') return null;
    const projectId = easProjectId();
    if (!projectId) {
      console.warn('[push] EAS projectId ausente em app.config.js; notificações desativadas.');
      return null;
    }
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    return data;
  } catch (error) {
    console.warn('[push] não foi possível obter o token', error);
    return null;
  }
}
