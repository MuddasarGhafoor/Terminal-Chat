// A form in the settings that asks for passwords or a PIN.

import {useState} from 'react';
import {View} from 'react-native';

import {errorText} from '../core/api';
import {Button, Field, Group, Problem, Words} from './ui';

interface Props<T> {
  title: string;
  text: string;
  /** What each field asks for. A PIN gets the keyboard with digits. */
  fields: ReadonlyArray<string | {label: string; digits: true}>;
  /** The word on the button. */
  action: string;
  danger?: boolean;
  /** Says what is wrong with the answers, before anything is done. */
  check?: (values: string[]) => string | null;
  run: (values: string[]) => Promise<T>;
  onBusy: (busy: boolean) => void;
  /** With what `run` returned, or without anything when it was cancelled. */
  onDone: (done: boolean, result?: T) => void;
}

export function SecretForm<T>({title, text, fields, action, danger, check, run, onBusy, onDone}: Props<T>) {
  const [values, setValues] = useState<string[]>(() => fields.map(() => ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const incomplete = values.some(value => !value);

  const submit = async () => {
    if (busy || incomplete) return;
    const problem = check?.(values) ?? null;
    setError(problem);
    if (problem) return;
    setBusy(true);
    onBusy(true);
    try {
      onDone(true, await run(values));
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    } finally {
      onBusy(false);
    }
  };

  return (
    <Group title={title}>
      <View style={{padding: 14}}>
        <Words dim>{text}</Words>
        {fields.map((field, i) => {
          const label = typeof field === 'string' ? field : field.label;
          return (
            <Field
              key={label}
              secret
              placeholder={label}
              keyboardType={typeof field === 'string' ? 'default' : 'number-pad'}
              autoFocus={i === 0}
              value={values[i]}
              onChangeText={value => setValues(values.map((old, at) => (at === i ? value : old)))}
              onSubmitEditing={() => void submit()}
              submitBehavior="submit"
              editable={!busy}
            />
          );
        })}
        <Problem text={error} />
        <View style={{flexDirection: 'row', justifyContent: 'flex-end', gap: 9, marginTop: 16}}>
          <Button label="Cancel" onPress={() => onDone(false)} disabled={busy} />
          <Button
            label={busy ? 'Working…' : action}
            kind={danger ? 'danger' : 'primary'}
            onPress={() => void submit()}
            disabled={busy || incomplete}
          />
        </View>
      </View>
    </Group>
  );
}
