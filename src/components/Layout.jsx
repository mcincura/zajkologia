import React from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Header from './Header';
import Footer from './Footer';
import WelcomeDiscountTokenSync from './WelcomeDiscountTokenSync';
import AttributionTracker from './AttributionTracker';
import VisitorChat from '../chat/VisitorChat';

const Layout = () => {
    const { pathname } = useLocation();
    const showChat = import.meta.env.VITE_CHAT_ENABLED !== 'false'
        && !/^\/(admin|checkout|downloads)(\/|$)/i.test(pathname);

    return (
        <div style={{
            display: 'flex',
            flexDirection: 'column',
            minHeight: '100vh'
        }}>
            <AttributionTracker />
            <WelcomeDiscountTokenSync />
            <Header />
            <main style={{ flex: 1, padding: '0rem 0' }}>
                <Outlet />
            </main>
            <Footer />
            {showChat && <VisitorChat />}
        </div>
    );
};

export default Layout;
