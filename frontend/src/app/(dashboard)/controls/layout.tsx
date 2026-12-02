import { Suspense, type ReactNode } from 'react';
import { ControlNavigation } from '@/components/controls/ControlNavigation';

export default function ControlsLayout({ children }: { children: ReactNode }) {
    return (
        <>
            <Suspense><ControlNavigation /></Suspense>
            {children}
        </>
    );
}
