# NetOptimizer Ultimate

Aplicación multiplataforma profesional para diagnosticar, comprender y optimizar de forma **real y reversible** la estabilidad de red, latencia, jitter, pérdida de paquetes, bufferbloat y microcortes en **Android (APK)** y **Windows 10/11 (EXE)**.

## Arquitectura del Monorepo

```text
netoptimizer-ultimate/
├── packages/core/       # Núcleo TypeScript compartido (métricas RFC 3550, bufferbloat, detector inteligente, optimizador reversible, gaming, comparador, informes)
├── apps/server/         # Backend real en Node.js (sondas ICMP/TCP, DNS benchmark, descarga/subida, bufferbloat, SSE en vivo, almacenamiento JSON)
├── apps/ui/             # Interfaz moderna oscura y responsiva (React + TypeScript + Vite)
├── apps/desktop/        # Proyecto Windows 10/11 (Electron + PowerShell/netsh + electron-builder -> .exe)
├── apps/android/        # Proyecto Android nativo (Capacitor + Kotlin sin root -> .apk)
└── .github/workflows/   # Workflows de CI para compilar el .apk y el .exe en la nube
```

## Principios de Seguridad y Honestidad Técnica

- **Sin root en Android:** No solicita root ni intenta modificar parámetros protegidos del kernel. Explica claramente cuando un ajuste (como DNS Privado) requiere ir a Ajustes.
- **Sin cambios destructivos:** No desactiva Windows Defender ni el firewall, no instala drivers automáticamente y no ejecuta tweaks peligrosos.
- **Autorización + respaldo reversible:** Toda optimización solicita confirmación explícita y guarda una copia de seguridad del estado anterior para revertirla en un clic.
- **Sin promesas falsas de ping:** Si tu red local/gateway está sana y el ping alto viene del ISP o la distancia geográfica, el detector lo atribuye honestamente al proveedor.

## Ejecutar y probar localmente

```bash
# Instalar dependencias
pnpm install

# Compilar núcleo, servidor e interfaz
pnpm build

# Ejecutar pruebas unitarias del núcleo
pnpm test

# Ejecutar un diagnóstico real desde consola
pnpm diagnose

# Iniciar el servidor + interfaz web en http://127.0.0.1:4789
pnpm start:server
```

## Compilar instaladores finales (.exe y .apk)

El repositorio incluye workflows listos en `.github/workflows/`:

- **Windows 10/11 (.exe NSIS y Portable):** `.github/workflows/build-windows.yml`
- **Android (.apk sin root):** `.github/workflows/build-android.yml`

También puedes compilar en un PC con Windows o Android Studio:
- Windows: `pnpm --filter @netoptimizer/desktop dist:win`
- Android: `cd apps/android && npx cap sync android && gradle assembleDebug`
