import { ForgotPasswordForm, LoginForm, ResetPasswordForm, SignupForm, VerifyEmailForm } from "wasp/client/auth";

function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth-page">
      <a className="brand-mark" href="/">PLAYBOX<span>+</span></a>
      <section className="auth-panel">
        <p className="eyebrow">Crew access</p>
        <h1>Back to the floor.</h1>
        {children}
      </section>
    </main>
  );
}

export function LoginPage() {
  return <AuthFrame><LoginForm /><p className="auth-switch"><a href="/request-password-reset">Forgot password?</a></p><p className="auth-switch">New to Playbox? <a href="/signup">Create an account</a></p></AuthFrame>;
}

export function SignupPage() {
  return <AuthFrame><SignupForm /><p className="auth-switch">Already set up? <a href="/login">Sign in</a></p></AuthFrame>;
}

export function EmailVerificationPage() {
  return <AuthFrame><VerifyEmailForm /><p className="auth-switch"><a href="/login">Back to sign in</a></p></AuthFrame>;
}

export function RequestPasswordResetPage() {
  return <AuthFrame><ForgotPasswordForm /></AuthFrame>;
}

export function PasswordResetPage() {
  return <AuthFrame><ResetPasswordForm /><p className="auth-switch"><a href="/login">Back to sign in</a></p></AuthFrame>;
}
