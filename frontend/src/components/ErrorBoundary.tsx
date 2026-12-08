/** A page that crashes says so instead of leaving a blank screen. The reference is the kind of error and a random mark,
 *  never the error's text: that can hold what someone typed. */
import { Component, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { Button } from '@/components/ui';

function Crashed({ reference }: { reference: string }) {
  const { t } = useTranslation();
  const offline = !navigator.onLine;
  return (
    <div className="mx-auto max-w-md space-y-3 px-4 py-12 text-center" role="alert">
      <h1 className="text-xl font-semibold">{t(offline ? 'crash.offlineTitle' : 'crash.title')}</h1>
      <p className="text-muted-fg">{t(offline ? 'crash.offlineBody' : 'crash.body')}</p>
      {!offline && <p className="text-sm text-muted-fg">{t('crash.ref')} <code className="select-all font-mono" data-testid="error-ref">{reference}</code></p>}
      <div className="flex flex-wrap justify-center gap-2 pt-2">
        <Button type="button" onClick={() => location.reload()}>{t('crash.reload')}</Button>
        <a className="btn btn-secondary btn-md" href="/">{t('nav.home')}</a>
      </div>
    </div>
  );
}

class Catch extends Component<{ at: string; children: ReactNode }, { reference: string | null; at: string }> {
  state: { reference: string | null; at: string } = { reference: null, at: this.props.at };
  static getDerivedStateFromError(error: unknown) {
    const name = error instanceof Error ? error.name : 'Error';
    return { reference: `${name}-${Math.random().toString(36).slice(2, 8)}` };
  }
  /** Going to another page gives it a fresh try. */
  static getDerivedStateFromProps(props: { at: string }, state: { at: string }) {
    return props.at === state.at ? null : { reference: null, at: props.at };
  }
  render() {
    return this.state.reference ? <Crashed reference={this.state.reference} /> : this.props.children;
  }
}

export function ErrorBoundary({ children }: { children: ReactNode }) {
  return <Catch at={useLocation().pathname}>{children}</Catch>;
}
