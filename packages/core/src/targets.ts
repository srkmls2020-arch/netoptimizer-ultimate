import type { GamingProfile } from './types.js';

export interface DnsCandidate {
  id: string;
  name: string;
  primaryIp: string;
  secondaryIp: string;
  dohUrl?: string;
}

export const DEFAULT_DNS_CANDIDATES: DnsCandidate[] = [
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    primaryIp: '1.1.1.1',
    secondaryIp: '1.0.0.1',
    dohUrl: 'https://cloudflare-dns.com/dns-query',
  },
  {
    id: 'google',
    name: 'Google Public DNS',
    primaryIp: '8.8.8.8',
    secondaryIp: '8.8.4.4',
    dohUrl: 'https://dns.google/dns-query',
  },
  {
    id: 'quad9',
    name: 'Quad9 (Seguridad)',
    primaryIp: '9.9.9.9',
    secondaryIp: '149.112.112.112',
    dohUrl: 'https://dns.quad9.net/dns-query',
  },
  {
    id: 'opendns',
    name: 'Cisco OpenDNS',
    primaryIp: '208.67.222.222',
    secondaryIp: '208.67.220.220',
  },
  {
    id: 'adguard',
    name: 'AdGuard DNS',
    primaryIp: '94.140.14.14',
    secondaryIp: '94.140.15.15',
    dohUrl: 'https://dns.adguard-dns.com/dns-query',
  },
];

export const DEFAULT_LATENCY_TARGETS = [
  { id: 'cloudflare', label: 'Cloudflare Anycast', host: '1.1.1.1', port: 443 },
  { id: 'google', label: 'Google Anycast', host: '8.8.8.8', port: 443 },
  { id: 'quad9', label: 'Quad9 Anycast', host: '9.9.9.9', port: 443 },
];

export const DEFAULT_SPEED_ENDPOINTS = {
  downloadUrl: (bytes: number) => `https://speed.cloudflare.com/__down?bytes=${bytes}`,
  uploadUrl: 'https://speed.cloudflare.com/__up',
};

export const GAMING_PROFILES: GamingProfile[] = [
  {
    id: 'roblox',
    name: 'Roblox',
    targetHost: 'www.roblox.com',
    targetPort: 443,
    protocol: 'tcp',
    maxAcceptablePingMs: 90,
    maxAcceptableJitterMs: 12,
    maxAcceptableLossPct: 1,
    description: 'Supervisa latencia, jitter y microcortes críticos para servidores de Roblox (sensible a pérdidas UDP/TCP).',
  },
  {
    id: 'minecraft',
    name: 'Minecraft',
    targetHost: 'api.minecraftservices.com',
    targetPort: 443,
    protocol: 'tcp',
    maxAcceptablePingMs: 100,
    maxAcceptableJitterMs: 15,
    maxAcceptableLossPct: 1,
    description: 'Detecta picos de latencia y desync que provocan rubberbanding o desconexiones en Minecraft Java/Bedrock.',
  },
  {
    id: 'l4d2',
    name: 'Left 4 Dead 2',
    targetHost: 'steamcommunity.com',
    targetPort: 443,
    protocol: 'tcp',
    maxAcceptablePingMs: 75,
    maxAcceptableJitterMs: 8,
    maxAcceptableLossPct: 0.5,
    description: 'Perfil estricto para shooters Source Engine (L4D2): prioriza jitter muy bajo y cero pérdida de paquetes.',
  },
  {
    id: 'custom',
    name: 'Servidor Personalizado',
    targetHost: '1.1.1.1',
    targetPort: 443,
    protocol: 'tcp',
    maxAcceptablePingMs: 80,
    maxAcceptableJitterMs: 10,
    maxAcceptableLossPct: 1,
    description: 'Monitorea cualquier IP o dominio de servidor de juego elegido por el usuario.',
  },
];
