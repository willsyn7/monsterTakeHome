import { Component, Input } from '@angular/core';

// Keep the live region mounted so assistive technology can announce changes.
@Component({
  selector: 'app-progress-status',
  standalone: true,
  template: `
    <div role="status" [class.loading-status]="message">
      @if (message) {
        <span class="plane-loader" aria-hidden="true">✈</span>
        <span>{{ message }}</span>
      }
    </div>
  `,
})
export class ProgressStatusComponent {
  @Input() message = '';
}
