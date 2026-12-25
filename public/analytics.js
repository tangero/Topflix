/**
 * Google Analytics 4 přes kontejner GTM-NQV6GLSS (měření G-GQEQ2Z7ZBC).
 * V samostatném souboru, protože CSP v _headers nepovoluje vložené skripty.
 * Měří jen produkční doménu, ne náhledy a lokální vývoj.
 */
(function () {
    'use strict';

    if (!/^(www\.)?topflix\.cz$/.test(window.location.hostname)) return;

    window.dataLayer = window.dataLayer || [];
    // gtag potřebuje objekt arguments, ne pole.
    window.gtag = function () { window.dataLayer.push(arguments); };

    // Jen návštěvnost. ad_user_data: 'denied' brání značce posílat Googlu
    // e-maily z formulářů newsletteru (kontejner má jejich sběr zapnutý).
    window.gtag('consent', 'default', {
        analytics_storage: 'granted',
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied'
    });
    window.gtag('js', new Date());

    var script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtm.js?id=GTM-NQV6GLSS';
    document.head.appendChild(script);
})();
