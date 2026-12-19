import React from "react";
import { Button, Input } from "@heroui/react";
import { Icon } from '@/components/Common/Iconify/icons';
import { RootStore } from "@/store/root";
import { ToastPlugin } from "@/store/module/Toast/Toast";
import { useTranslation } from "react-i18next";
import { api } from "@/lib/trpc";
import { GradientBackground } from "@/components/Common/GradientBackground";
import { Link, useNavigate } from "react-router-dom";
import { useTheme } from "next-themes";
import { TurnstileWidget, TurnstileWidgetHandle } from "@/components/Common/TurnstileWidget";

type RegistrationConfig = {
  enabled: boolean;
  turnstileRequired: boolean;
  turnstileConfigured: boolean;
  turnstileSiteKey: string | null;
};

export default function Component() {
  const [isVisible, setIsVisible] = React.useState(false);
  const [isConfirmVisible, setIsConfirmVisible] = React.useState(false);

  const toggleVisibility = () => setIsVisible(!isVisible);
  const toggleConfirmVisibility = () => setIsConfirmVisible(!isConfirmVisible);

  const [user, setUser] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [password2, setPassword2] = React.useState("");
  const [registration, setRegistration] = React.useState<RegistrationConfig | null>(null);
  const [registrationLoading, setRegistrationLoading] = React.useState(true);
  const [registrationError, setRegistrationError] = React.useState(false);
  const [turnstileToken, setTurnstileToken] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const turnstileRef = React.useRef<TurnstileWidgetHandle>(null);
  const { theme } = useTheme();
  const { t } = useTranslation()
  const navigate = useNavigate()

  React.useEffect(() => {
    let cancelled = false;
    api.users.registrationConfig.query()
      .then((config) => {
        if (!cancelled) setRegistration(config);
      })
      .catch(() => {
        if (!cancelled) setRegistrationError(true);
      })
      .finally(() => {
        if (!cancelled) setRegistrationLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const turnstileUnavailable = !!registration?.turnstileRequired && !registration.turnstileConfigured;
  const registrationUnavailable = registrationError || !registration?.enabled || turnstileUnavailable;
  const canSubmit = !submitting && !registrationUnavailable && (!registration?.turnstileRequired || !!turnstileToken);

  return (
    <GradientBackground className="overflow-y-auto">
      <div className="flex min-h-full w-full items-center justify-center px-2 py-5 sm:px-4 sm:py-8">
        <div className="flex w-full max-w-sm flex-col gap-4 rounded-large bg-content1 px-5 pb-8 pt-6 shadow-large sm:px-8 sm:pb-10">
          <p className="pb-4 text-left text-3xl font-semibold">
            {t('sign-up')}
            <span aria-label="emoji" className="ml-2" role="img">
              👋
            </span>
          </p>
          {registrationLoading ? (
            <div className="flex min-h-[220px] items-center justify-center">
              <span className="h-6 w-6 animate-spin rounded-full border-2 border-default-300 border-t-primary" aria-label={t('loading')} />
            </div>
          ) : registrationUnavailable ? (
            <p className="py-6 text-center text-small text-default-500">
              {registration && !registration.enabled
                ? t('registration-currently-closed')
                : t('registration-temporarily-unavailable')}
            </p>
          ) : (
            <form className="flex flex-col gap-4" onSubmit={(e) => e.preventDefault()}>
              <Input
                isRequired
                label={t('username')}
                labelPlacement="outside"
                name="username"
                placeholder={t('enter-your-username')}
                type="text"
                autoComplete="username"
                variant="bordered"
                value={user}
                isDisabled={submitting}
                onChange={e => setUser(e.target.value)}
              />
              <Input
                isRequired
                endContent={
                  <button type="button" onClick={toggleVisibility}>
                    {isVisible ? (
                      <Icon
                        className="pointer-events-none text-2xl text-default-400"
                        icon="solar:eye-closed-linear"
                      />
                    ) : (
                      <Icon
                        className="pointer-events-none text-2xl text-default-400"
                        icon="solar:eye-bold"
                      />
                    )}
                  </button>
                }
                label={t('password')}
                labelPlacement="outside"
                name="password"
                placeholder={t('enter-your-password')}
                type={isVisible ? "text" : "password"}
                autoComplete="new-password"
                variant="bordered"
                value={password}
                isDisabled={submitting}
                onChange={e => setPassword(e.target.value)}
              />
              <Input
                isRequired
                endContent={
                  <button type="button" onClick={toggleConfirmVisibility}>
                    {isConfirmVisible ? (
                      <Icon
                        className="pointer-events-none text-2xl text-default-400"
                        icon="solar:eye-closed-linear"
                      />
                    ) : (
                      <Icon
                        className="pointer-events-none text-2xl text-default-400"
                        icon="solar:eye-bold"
                      />
                    )}
                  </button>
                }
                label={t('confirm-password')}
                labelPlacement="outside"
                name="confirmPassword"
                placeholder={t('confirm-your-password')}
                type={isConfirmVisible ? "text" : "password"}
                autoComplete="new-password"
                variant="bordered"
                value={password2}
                isDisabled={submitting}
                onChange={e => setPassword2(e.target.value)}
              />
              {registration?.turnstileRequired && registration.turnstileSiteKey && (
                <TurnstileWidget
                  ref={turnstileRef}
                  siteKey={registration.turnstileSiteKey}
                  theme={theme === "dark" ? "dark" : theme === "light" ? "light" : "auto"}
                  onVerify={(token) => setTurnstileToken(token)}
                  onExpire={() => setTurnstileToken("")}
                  onError={() => setTurnstileToken("")}
                />
              )}
              <Button color="primary" type="submit" isLoading={submitting} isDisabled={!canSubmit} onPress={async () => {
                if (submitting) return
                if (!user.trim() || !password || !password2) {
                  return RootStore.Get(ToastPlugin).error(t('required-items-cannot-be-empty'))
                }
                if (password != password2) {
                  return RootStore.Get(ToastPlugin).error(t('the-two-passwords-are-inconsistent'))
                }
                if (registration?.turnstileRequired && !turnstileToken) {
                  return RootStore.Get(ToastPlugin).error(t('complete-human-verification'))
                }
                setSubmitting(true)
                try {
                  await api.users.register.mutate({
                    name: user.trim(),
                    password,
                    turnstileToken: registration?.turnstileRequired ? turnstileToken : undefined,
                  })
                  RootStore.Get(ToastPlugin).success(t('create-successfully-is-about-to-jump-to-the-login'))
                  setTimeout(() => {
                    navigate('/signin')
                  }, 1000)
                } catch (error) {
                  setSubmitting(false)
                  setTurnstileToken("")
                  turnstileRef.current?.reset()
                  try {
                    setRegistration(await api.users.registrationConfig.query())
                    setRegistrationError(false)
                  } catch {
                    setRegistrationError(true)
                  }
                  return RootStore.Get(ToastPlugin).error(error.message)
                }
              }}>
                {t('sign-up')}
              </Button>
            </form>
          )}
          <p className="text-center text-small">
            <Link to="/signin">
              {t('already-have-an-account-direct-login')}
            </Link>
          </p>
        </div>
      </div>
    </GradientBackground>
  );
}
