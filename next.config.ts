import type { NextConfig } from 'next';

const config: NextConfig = {
  turbopack: { root: import.meta.dirname },
  serverExternalPackages: ['mongoose', 'mongodb', 'agenda', '@agendajs/mongo-backend'],
};

export default config;
