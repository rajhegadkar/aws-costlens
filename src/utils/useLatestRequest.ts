import { useCallback, useRef } from 'react';

/**
 * v3.2.6: keeps only the newest request's answer.
 *
 * Wrap a data request with the returned function. If another request is started through the same
 * function before this one finishes, the older promise never settles, so its .then / .catch /
 * .finally handlers do not run. This stops a slow answer for a previously selected month from
 * replacing the figures of the month that is selected now.
 *
 * Use one tracker per independent data source on a page.
 */
export function useLatestRequest() {
  const counter = useRef(0);
  return useCallback(<T,>(request: Promise<T>): Promise<T> => {
    const id = ++counter.current;
    return new Promise<T>((resolve, reject) => {
      request.then(
        value => {
          if (id === counter.current) resolve(value);
        },
        error => {
          if (id === counter.current) reject(error);
        }
      );
    });
  }, []);
}
