import { createFileRoute } from '@tanstack/react-router';
import { PcapImportPage } from '@/features/pcap/pcap-import-page';

export const Route = createFileRoute('/flow/pcap')({ component: PcapImportPage });
