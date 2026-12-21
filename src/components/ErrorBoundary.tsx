import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { getFirestoreQuotaUpgradeLink, isQuotaExceededError } from '../services/firebase';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
  isQuota: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    errorMessage: '',
    isQuota: false,
  };

  static getDerivedStateFromError(error: Error): State {
    const quota = isQuotaExceededError(error);
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred.',
      isQuota: quota,
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Padmini Chat boundary caught error:', error, info);
  }

  handleReload = (): void => {
    this.setState({ hasError: false, errorMessage: '', isQuota: false });
    window.location.reload();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F4F2EE] p-4">
          <div className="w-full max-w-md rounded-lg border border-[#E0DFDC] bg-white p-6 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#FDF3F2] text-[#B24020]">
              <AlertCircle className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-lg font-semibold text-[#191919]">Something went wrong</h1>
            <p className="mt-2 text-sm text-[#5E5E5E]">
              {this.state.isQuota
                ? 'Daily Firebase Spark free-tier quota was reached. Quota resets at midnight Pacific time.'
                : 'Padmini Chat encountered an issue while syncing data.'}
            </p>
            {this.state.isQuota ? (
              <a
                href={getFirestoreQuotaUpgradeLink()}
                target="_blank"
                rel="noreferrer"
                className="mt-4 inline-flex items-center justify-center rounded-full bg-[#0A66C2] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#004182]"
              >
                Open Firebase Usage Console
              </a>
            ) : (
              <p className="mt-3 max-h-24 overflow-auto rounded bg-[#F4F2EE] p-2 text-left text-xs text-[#5E5E5E]">
                {this.state.errorMessage.slice(0, 240)}
              </p>
            )}
            <button
              type="button"
              onClick={this.handleReload}
              className="mt-4 inline-flex items-center justify-center gap-2 rounded-full border border-[#0A66C2] px-5 py-2 text-sm font-semibold text-[#0A66C2] transition-colors hover:bg-[#E8F3FF]"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
