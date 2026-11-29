const variants = {
  responsavel: {
    name: 'Ampara',
    slug: 'ampara-responsavel',
    scheme: 'ampararesponsavel',
    package: 'com.amparakids.responsavel',
    role: 'parent',
    icon: './assets/images/icon-ampara.png',
    // ID do projeto no expo.dev (Expo Push). Preencher via env ou direto aqui.
    easProjectId: '5bb229e5-4e5b-4914-84b2-25c5127f0f69',
  },
  crianca: {
    name: 'Ampara Kids',
    slug: 'ampara-crianca',
    scheme: 'amparacrianca',
    package: 'com.amparakids.crianca',
    role: 'child',
    icon: './assets/images/icon-ampara-kids.png',
    easProjectId: '07623103-09b4-40f6-a4a7-3331baf05697',
  },
};

module.exports = ({ config }) => {
  const variantName = process.env.AMPARA_APP ?? 'responsavel';
  const variant = variants[variantName];

  if (!variant) {
    throw new Error(
      `AMPARA_APP inválido: ${variantName}. Use "responsavel" ou "crianca".`,
    );
  }

  const plugins = (config.plugins ?? []).filter((plugin) => {
    const name = Array.isArray(plugin) ? plugin[0] : plugin;
    return name !== 'expo-camera'
      && name !== '@clerk/expo'
      && name !== 'expo-location'
      && name !== 'expo-secure-store';
  });
  if (variant.role === 'parent') {
    // Parent app offers native Sign in with Apple (iOS) next to Google and email.
    plugins.push(['@clerk/expo', { appleSignIn: true }]);
    plugins.push('expo-apple-authentication');
  } else {
    plugins.push([
      'expo-location',
      {
        locationWhenInUsePermission: 'Permita que o Ampara compartilhe sua localização atual com seu responsável quando você tocar em Compartilhar localização.',
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ]);
  }
  plugins.push('expo-secure-store');
  plugins.push(['expo-notifications', { defaultChannel: 'mensagens' }]);
  plugins.push([
    'expo-audio',
    {
      microphonePermission: 'Permita que o Ampara grave mensagens de voz durante uma conversa.',
      recordAudioAndroid: true,
      enableBackgroundPlayback: false,
      enableBackgroundRecording: false,
    },
  ]);
  plugins.push([
    '@config-plugins/react-native-webrtc',
    {
      cameraPermission: 'O Ampara usa a câmera durante chamadas iniciadas por você ou pelo seu responsável.',
      microphonePermission: 'O Ampara usa o microfone durante chamadas iniciadas por você ou pelo seu responsável.',
    },
  ]);
  plugins.push([
    'expo-image-picker',
    {
      photosPermission: 'Permita escolher uma foto para enviar na conversa privada do Ampara.',
      cameraPermission: 'O Ampara usa a câmera durante chamadas iniciadas por você ou pelo seu responsável.',
      microphonePermission: 'O Ampara usa o microfone durante chamadas iniciadas por você ou pelo seu responsável.',
    },
  ]);
  plugins.push('./plugins/with-android-packaging');
  plugins.push('./plugins/with-ios-deployment-target');
  plugins.push('./plugins/with-ios-scene-lifecycle');
  if (variant.role === 'child') {
    plugins.push('./plugins/with-child-ios-pods');
  }

  return {
    ...config,
    name: variant.name,
    slug: variant.slug,
    scheme: variant.scheme,
    icon: variant.icon,
    splash: { ...config.splash, image: variant.icon },
    android: {
      ...config.android,
      package: variant.package,
      versionCode: 2,
      blockedPermissions: [
        ...(config.android?.blockedPermissions ?? []),
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.SYSTEM_ALERT_WINDOW',
        // Vem do expo-audio; o app não toca mídia em segundo plano. Sem ela, o Play
        // Console não exige a declaração de serviço em primeiro plano (26/11/2026).
        'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
        ...(variant.role === 'parent'
          ? ['android.permission.ACCESS_COARSE_LOCATION', 'android.permission.ACCESS_FINE_LOCATION']
          : []),
      ],
    },
    ios: {
      ...config.ios,
      bundleIdentifier: variant.package,
      ...(variant.role === 'parent' ? { buildNumber: '18', usesAppleSignIn: true } : {}),
      // Clerk's native iOS SDK requires iOS 17; keep the child app on its
      // existing lower deployment target because it does not include Clerk.
      deploymentTarget: variant.role === 'parent' ? '17.0' : '15.1',
      infoPlist: {
        ...config.ios?.infoPlist,
        NSLocalNetworkUsageDescription:
          'Permita o acesso à rede local para conectar o Ampara ao servidor de desenvolvimento durante os testes.',
      },
    },
    web: { ...config.web, favicon: variant.icon },
    plugins,
    // O eas-cli às vezes grava extra.eas.projectId no app.json; ignoramos esse
    // valor para um app nunca herdar o projeto do outro. O ID vem só da variante.
    extra: {
      ...Object.fromEntries(Object.entries(config.extra ?? {}).filter(([key]) => key !== 'eas')),
      appRole: variant.role,
      ...(variant.easProjectId ? { eas: { projectId: variant.easProjectId } } : {}),
    },
  };
};
