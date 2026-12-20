import { Component, Input } from '@angular/core';

import type { Locale } from './translations';

@Component({
  selector: 'app-site-footer',
  standalone: true,
  template: `
    <footer class="site-footer">
      <section class="footer-legal" aria-label="Legal information and partners">
        <div class="footer-container legal-content">
          <p class="legal-disclosure">
            {{ locale === 'es' ? spanishDisclosure : englishDisclosure }}
          </p>

          <ul class="travel-licenses">
            <li>
              {{
                locale === 'es'
                  ? 'Florida: Licencia de vendedor de viajes No. ST42014'
                  : 'Florida Seller of Travel License No. ST42014'
              }}
            </li>
            <li>
              {{
                locale === 'es'
                  ? 'California: Licencia de vendedor de viajes No. 2153955-50'
                  : 'California Seller of Travel License No. 2153955-50'
              }}
            </li>
            <li>
              {{
                locale === 'es'
                  ? 'Washington UBI No.: 605-218-030'
                  : 'Washington UBI #: 605-218-030'
              }}
            </li>
          </ul>

          <a class="privacy-link" href="https://monsterrg.com/privacy-policy/">
            {{ locale === 'es' ? 'Ver nuestra Política de privacidad' : 'View our Privacy Policy' }}
          </a>

          <div class="partner-badges" aria-label="Community partners and organizations">
            <a
              href="https://www.bbb.org/us/sc/myrtle-beach/profile/travel-agency/monster-reservations-group-llc-0593-90038192#bbbseal"
              aria-label="Better Business Bureau"
            >
              <img src="assets/partner-bbb.png" alt="Better Business Bureau" />
            </a>
            <a href="https://www.cancer.org/" aria-label="American Cancer Society">
              <img src="assets/partner-cancer-society.png" alt="American Cancer Society" />
            </a>
            <a href="https://freedomministry.org/" aria-label="Freedom Ministry">
              <img src="assets/partner-freedom-ministry.jpg" alt="Freedom Ministry" />
            </a>
            <a href="https://www.ladybug.org/" aria-label="Ladybug">
              <img src="assets/partner-ladybug.jpg" alt="Ladybug" />
            </a>
            <a href="https://pgahope.com/" aria-label="PGA HOPE">
              <img src="assets/partner-pga-hope.jpg" alt="PGA HOPE" />
            </a>
          </div>
        </div>
      </section>

      <div class="copyright-strip">
        Copyright 2026 © Monster Reservations Group. Site Design by
        <a href="https://theimpactguys.com/" target="_blank" rel="noopener noreferrer">
          The Impact Guys
        </a>
        (9-26)
      </div>
    </footer>
  `,
})
export class SiteFooterComponent {
  @Input() locale: Locale = 'en';

  protected readonly englishDisclosure =
    'THIS ADVERTISING MATERIAL IS BEING USED FOR THE PURPOSE OF SOLICITING THE SALE OF TIMESHARE INTERESTS. THIS ADVERTISING MATERIAL IS BEING USED FOR THE PURPOSE OF SOLICITING THE SALE OF TIME-SHARE PROPERTY OR INTERESTS IN TIME-SHARE PROPERTY.';

  protected readonly spanishDisclosure =
    'ESTE MATERIAL PUBLICITARIO SE UTILIZA CON EL PROPÓSITO DE SOLICITAR LA VENTA DE INTERESES DE TIEMPO COMPARTIDO. ESTE MATERIAL PUBLICITARIO SE UTILIZA CON EL PROPÓSITO DE SOLICITAR LA VENTA DE PROPIEDADES DE TIEMPO COMPARTIDO O INTERESES EN PROPIEDADES DE TIEMPO COMPARTIDO.';
}
