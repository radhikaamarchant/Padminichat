import React, { Component, type ReactNode } from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Uncaught UI error:', error, info.componentStack);
  }

  handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F0F2F5] p-4">
        <div className="w-full max-w-md rounded-xl border border-[#E9EDEF] bg-white p-6 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#FDF3F2] text-[#B24020]">
            <AlertCircle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-3 text-[18px] font-semibold text-[#111B21]">Something went wrong</h1>
          <p className="mt-1.5 text-[13px] text-[#667781]">{this.state.errorMessage}</p>
          <button
            type="button"
            onClick={this.handleReload}
            className="mt-5 inline-flex h-10 items-center gap-2 rounded-full bg-[#008069] px-5 text-[13px] font-semibold text-white hover:bg-[#006654]"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Reload Padmini Chat
          </button>
        </div>
      </div>
    );
  }
}
