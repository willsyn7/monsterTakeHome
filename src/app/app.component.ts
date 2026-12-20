import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { CommonModule } from '@angular/common';
import { afterNextRender, Component, ElementRef, Injector } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { firstValueFrom } from 'rxjs';
import { apiBaseUrl } from './firebase-config.generated';
import { auth } from './firebase';
import {
  clearInvitationCode,
  readInvitation,
  readInvitationCode,
  saveInvitation,
  type FlightInvitation,
} from './flight-invitation';
import { ProgressStatusComponent } from './progress-status.component';
import { SiteFooterComponent } from './site-footer.component';
import { translations, Locale, TranslationKey } from './translations';

type SignInMethod = 'email' | 'google';

const authErrorMessages: Record<string, string> = {
  'auth/invalid-credential': 'Email or password is incorrect.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/popup-closed-by-user': 'Google sign-in was closed before it finished.',
  'auth/popup-blocked': 'Allow popups for this site, then try Google sign-in again.',
  'auth/unauthorized-domain':
    'This site is not authorized for Firebase sign-in. Add its domain in Firebase Authentication settings.',
};

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, SiteFooterComponent, ProgressStatusComponent],
  templateUrl: './app.component.html',
  host: { '(window:hashchange)': 'openInvitationLink()' },
})
export class AppComponent {
  locale: Locale = localStorage.getItem('airport-locale') === 'es' ? 'es' : 'en';
  authForm: FormGroup;
  form: FormGroup;
  signedIn = false;
  review = false;
  success = false;
  busy = false;
  error = '';
  uid = '';
  invitationRequired = Boolean(apiBaseUrl);
  invitation: FlightInvitation | null = null;
  checkingInvitation = false;
  invitationError: TranslationKey = 'inviteRequired';
  private invitationCheck = 0;
  private invitationCode: string | null = this.invitationRequired ? readInvitationCode() : null;

  get canSubmitFlights(): boolean {
    return !this.invitationRequired || Boolean(this.invitation && this.invitation.expiresAt > Date.now());
  }

  constructor(
    formBuilder: FormBuilder,
    private http: HttpClient,
    private host: ElementRef<HTMLElement>,
    private injector: Injector,
  ) {
    this.authForm = formBuilder.group({
      email: ['', [Validators.required, Validators.email]],
      password: ['', Validators.required],
    });

    this.form = formBuilder.group({
      airline: ['', [Validators.required, Validators.pattern(/\S/)]],
      flightNumber: ['', [Validators.required, Validators.pattern(/\S/)]],
      arrivalDate: ['', Validators.required],
      arrivalTime: ['', Validators.required],
      numOfGuests: [1, [Validators.required, Validators.min(1), Validators.pattern(/^\d+$/)]],
      comments: [''],
    });

    document.documentElement.lang = this.locale;
    onAuthStateChanged(auth, (user) => {
      if (this.uid !== (user?.uid ?? '')) {
        this.form.reset({ numOfGuests: 1 });
        this.review = false;
        this.success = false;
        this.invitation = null;
      }

      this.signedIn = !!user;
      this.uid = user?.uid || '';

      if (user) {
        this.restore();
        void this.checkInvitation(user);
      }
    });
  }

  setLocale(locale: Locale): void {
    this.locale = locale;
    localStorage.setItem('airport-locale', locale);
    document.documentElement.lang = locale;
  }

  t(key: TranslationKey): string {
    return translations[this.locale][key];
  }

  invalid(name: string): boolean {
    const control = this.form.get(name);
    return !!control?.invalid && control.touched;
  }

  async signIn(method: SignInMethod): Promise<void> {
    if (this.busy || (method === 'email' && this.authForm.invalid)) return;

    this.busy = true;
    this.error = '';

    try {
      // Google OAuth runs through Firebase. The Worker receives a Firebase ID token.
      if (method === 'google') {
        await signInWithPopup(auth, new GoogleAuthProvider());
      } else {
        await signInWithEmailAndPassword(
          auth,
          this.authForm.value.email || '',
          this.authForm.value.password || '',
        );
      }
      this.authForm.reset();
      if (!this.invitationRequired) this.focusAfterRender('#flight-heading');
    } catch (error: unknown) {
      this.error = this.authError(error);
    } finally {
      this.busy = false;
    }
  }

  openInvitationLink(): void {
    // Opening a link in the same tab can change only the fragment, without reloading Angular.
    if (!this.invitationRequired || !new URLSearchParams(location.hash.slice(1)).has('invite')) {
      return;
    }
    this.invitationCode = readInvitationCode();
    this.invitation = null;
    const user = auth.currentUser;
    if (user) void this.checkInvitation(user);
  }

  private async checkInvitation(user: User): Promise<void> {
    if (!this.invitationRequired) return;
    const check = ++this.invitationCheck;
    const isCurrentCheck = () => check === this.invitationCheck && auth.currentUser?.uid === user.uid;
    const code = this.invitationCode;

    if (!code) {
      this.checkingInvitation = false;
      this.invitation = code === '' ? null : readInvitation(user.uid);
      this.invitationError = this.invitationCode === '' ? 'inviteInvalid' : 'inviteRequired';
      this.focusAfterRender(this.canSubmitFlights ? '#flight-heading' : '#invite-heading');
      return;
    }

    this.checkingInvitation = true;
    try {
      const token = await user.getIdToken();
      const invitation = await firstValueFrom(
        this.http.post<FlightInvitation>(`${apiBaseUrl}/api/invites/redeem`, { code }, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      if (!isCurrentCheck()) return;

      saveInvitation(user.uid, invitation);
      clearInvitationCode();
      this.invitationCode = null;
      this.invitation = invitation;
    } catch (error: unknown) {
      if (!isCurrentCheck()) return;
      this.invitationError = error instanceof HttpErrorResponse && error.status === 403
        ? 'inviteInvalid'
        : 'inviteUnavailable';
    } finally {
      if (isCurrentCheck()) {
        this.checkingInvitation = false;
        this.focusAfterRender(this.canSubmitFlights ? '#flight-heading' : '#invite-heading');
      }
    }
  }

  retryInvitation(): void {
    const user = auth.currentUser;
    if (user && !this.checkingInvitation) void this.checkInvitation(user);
  }

  private authError(error: unknown): string {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code: unknown }).code)
        : '';

    return authErrorMessages[code] || 'Sign-in could not be completed. Please try again.';
  }

  async signOut(): Promise<void> {
    if (this.busy || this.checkingInvitation) return;
    const draftKey = this.draftKey();

    try {
      await firebaseSignOut(auth);
      sessionStorage.removeItem(draftKey);
      this.error = '';
      this.focusAfterRender('#sign-in-heading');
    } catch {
      this.error = 'Sign-out could not be completed. Please try again.';
    }
  }

  // Focus the new heading after Angular renders each changed form step.
  private focusAfterRender(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }

  private draftKey(): string {
    return `airport-draft:${this.uid}`;
  }

  private idempotencyKey(): string {
    return `${this.draftKey()}:id`;
  }

  private save(): void {
    sessionStorage.setItem(this.draftKey(), JSON.stringify(this.form.getRawValue()));
  }

  private restore(): void {
    const key = this.draftKey();
    const savedDraft = sessionStorage.getItem(key) ?? localStorage.getItem(key);
    // Remove drafts persisted by older versions after moving them into this tab.
    if (savedDraft) sessionStorage.setItem(key, savedDraft);
    localStorage.removeItem(key);
    if (!savedDraft) return;

    try {
      this.form.patchValue(JSON.parse(savedDraft));
    } catch {
      sessionStorage.removeItem(this.draftKey());
    }
  }

  reviewDetails(): void {
    this.form.markAllAsTouched();

    if (!this.form.valid) {
      this.host.nativeElement
        .querySelector<HTMLElement>('form input[aria-invalid="true"], form input.ng-invalid')
        ?.focus();
      return;
    }

    this.error = '';
    this.review = true;
    this.save();
    this.focusAfterRender('#flight-heading');
  }

  editDetails(): void {
    this.review = false;
    this.error = '';
    this.focusAfterRender('#airline');
  }

  async submit(): Promise<void> {
    if (this.busy || !this.canSubmitFlights) return;

    this.busy = true;
    this.error = '';

    const key = localStorage.getItem(this.idempotencyKey()) || crypto.randomUUID();
    localStorage.setItem(this.idempotencyKey(), key);

    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Authentication required');

      const { comments, ...flight } = this.form.getRawValue();
      // Angular form resets and older drafts can leave optional comments as null.
      const notes = typeof comments === 'string' ? comments.trim() : '';
      const flightPayload = notes ? { ...flight, comments: notes } : flight;

      const result = await firstValueFrom(
        this.http.post<{ state: string }>(`${apiBaseUrl}/api/flight`, flightPayload, {
          headers: {
            'Idempotency-Key': key,
            Authorization: `Bearer ${token}`,
            ...(this.invitation ? { 'X-Flight-Invite': this.invitation.inviteId } : {}),
          },
        }),
      );

      if (result.state !== 'success') {
        this.error = 'Your submission is still pending. Please check with your travel advisor.';
        return;
      }

      this.success = true;
      this.focusAfterRender('#confirmation-title');
      sessionStorage.removeItem(this.draftKey());
      localStorage.removeItem(this.idempotencyKey());
    } catch (error: unknown) {
      if (this.invitationRequired && error instanceof HttpErrorResponse && error.status === 403) {
        this.invitation = null;
        this.invitationError = 'inviteInvalid';
        this.focusAfterRender('#invite-heading');
        return;
      }
      this.error =
        'We couldn’t confirm receipt. Your details are saved in this tab. Please contact your travel advisor before trying again.';
    } finally {
      this.busy = false;
    }
  }
}
