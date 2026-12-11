import { useEffect } from 'react';
import { TopBar } from './components/TopBar';
import { ErrorPanel, Loading } from './components/ui';
import { useRoute, type Route } from './lib/router';
import { EndpointsProvider, RepoProvider, ToastProvider, useEndpoints } from './lib/state';
import { ChartPage } from './pages/ChartPage';
import { ChartsPage } from './pages/ChartsPage';
import { ComparePage } from './pages/ComparePage';
import { EndpointsPage } from './pages/EndpointsPage';
import { RepositoryPage } from './pages/RepositoryPage';
import { UploadPage } from './pages/UploadPage';

function title(route: Route): string {
  switch (route.page) {
    case 'chart':
      return route.version ? `${route.name} ${route.version}` : route.name;
    case 'compare':
      return `Compare ${route.name}`;
    case 'upload':
      return 'Upload';
    case 'repository':
      return 'Repository';
    case 'endpoints':
      return 'Endpoints';
    default:
      return 'Charts';
  }
}

function Page({ route }: { route: Route }) {
  switch (route.page) {
    case 'chart':
      return <ChartPage route={route} />;
    case 'compare':
      return <ComparePage route={route} />;
    case 'upload':
      return <UploadPage />;
    case 'repository':
      return <RepositoryPage />;
    case 'endpoints':
      return <EndpointsPage key={route.edit ?? ''} editId={route.edit} />;
    case 'notfound':
      return (
        <div className="page">
          <h1>Page not found</h1>
          <p>
            <a href="#/">Show all charts</a>
          </p>
        </div>
      );
    default:
      return <ChartsPage />;
  }
}

function Shell() {
  const route = useRoute();
  const { active, config, configError } = useEndpoints();
  const pageKey = route.page === 'chart' || route.page === 'compare' ? `${route.page}:${route.name}` : route.page;

  useEffect(() => {
    document.title = `${title(route)} · ChartMuseum`;
  }, [route]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pageKey]);

  let body;
  if (configError) {
    body = (
      <div className="page">
        <ErrorPanel title="The web server is not answering" error={configError} onRetry={() => location.reload()} />
      </div>
    );
  } else if (!config) {
    body = (
      <div className="page">
        <Loading />
      </div>
    );
  } else if (!active) {
    body = <EndpointsPage />;
  } else {
    body = <Page route={route} />;
  }

  return (
    <>
      <button type="button" className="skip-link" onClick={() => document.getElementById('main')?.focus()}>
        Skip to content
      </button>
      <TopBar route={route} />
      <main id="main" tabIndex={-1}>
        {body}
      </main>
    </>
  );
}

export function App() {
  return (
    <EndpointsProvider>
      <ToastProvider>
        <RepoProvider>
          <Shell />
        </RepoProvider>
      </ToastProvider>
    </EndpointsProvider>
  );
}
