import React, { useState } from 'react';
import {
  Alert, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet,
  Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { BusinessParty, PartyType, useBusinessStore } from '../store/businessStore';
import { CapitalPool, useCapitalStore } from '../store/capitalStore';
import { isLedgerDateInput } from '../utils/ledgerValidation';
import { COLORS } from '../theme';

type Props = ({ kind: 'business'; ledger: BusinessParty } | { kind: 'capital'; ledger: CapitalPool }) & {
  onClose: () => void;
};

/** Mount only while editing, so each opening starts with a fresh, isolated draft. */
export function LedgerEditModal(props: Props) {
  const { onClose } = props;
  const [title, setTitle] = useState(props.kind === 'business' ? props.ledger.name : props.ledger.title);
  const [notes, setNotes] = useState(props.kind === 'business' ? props.ledger.notes ?? '' : props.ledger.description);
  const [phone, setPhone] = useState(props.kind === 'business' ? props.ledger.phone : '');
  const [partyType, setPartyType] = useState<PartyType>(props.kind === 'business' ? props.ledger.party_type : 'customer');
  const [budget, setBudget] = useState(props.kind === 'capital' ? String(props.ledger.total_budget) : '');
  const [date, setDate] = useState(props.kind === 'capital' ? props.ledger.start_date.slice(0, 10) : '');

  const save = () => {
    if (!title.trim()) {
      Alert.alert('Required', 'Ledger name is required.');
      return;
    }
    if (props.kind === 'business') {
      const store = useBusinessStore.getState();
      if (!store.parties.some(party => party.id === props.ledger.id)) {
        Alert.alert('Ledger unavailable', 'This party has been deleted.');
        return;
      }
      store.updateParty(props.ledger.id, { name: title, phone, notes, party_type: partyType });
    } else {
      const amount = Number(budget);
      if (!budget.trim() || !Number.isFinite(amount) || amount <= 0) {
        Alert.alert('Invalid budget', 'Enter a budget greater than zero.');
        return;
      }
      if (!isLedgerDateInput(date)) {
        Alert.alert('Invalid date', 'Enter a valid start date in YYYY-MM-DD format.');
        return;
      }
      const store = useCapitalStore.getState();
      const existing = store.capitalPools.find(pool => pool.id === props.ledger.id);
      if (!existing) {
        Alert.alert('Ledger unavailable', 'This capital pool has been deleted.');
        return;
      }
      store.updateCapitalPool(props.ledger.id, {
        title, total_budget: amount, description: notes,
        start_date: date === existing.start_date.slice(0, 10) ? existing.start_date : date,
      });
    }
    onClose();
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.box}>
            <Text style={styles.heading}>{props.kind === 'business' ? 'Edit Business Ledger' : 'Edit Capital Pool'}</Text>
            <Text style={styles.label}>{props.kind === 'business' ? 'Name' : 'Project title'}</Text>
            <TextInput accessibilityLabel="Ledger name" style={styles.input} value={title} onChangeText={setTitle} />
            {props.kind === 'business' ? <>
              <Text style={styles.label}>Party type</Text>
              <View style={styles.row}>
                {(['customer', 'supplier'] as const).map(type => (
                  <TouchableOpacity key={type} accessibilityRole="radio" accessibilityState={{ selected: partyType === type }}
                    style={[styles.chip, partyType === type && styles.selected]} onPress={() => setPartyType(type)}>
                    <Text style={styles.buttonText}>{type === 'customer' ? 'Customer' : 'Supplier'}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.label}>Phone (optional)</Text>
              <TextInput accessibilityLabel="Phone" style={styles.input} keyboardType="phone-pad" value={phone} onChangeText={setPhone} />
            </> : <>
              <Text style={styles.label}>Total budget</Text>
              <TextInput accessibilityLabel="Total budget" style={styles.input} keyboardType="decimal-pad" value={budget} onChangeText={setBudget} />
              <Text style={styles.label}>Start date (YYYY-MM-DD)</Text>
              <TextInput accessibilityLabel="Start date" style={styles.input} value={date} onChangeText={setDate} />
            </>}
            <Text style={styles.label}>{props.kind === 'business' ? 'Notes (optional)' : 'Description (optional)'}</Text>
            <TextInput accessibilityLabel="Ledger description or notes" style={[styles.input, styles.notes]} multiline value={notes} onChangeText={setNotes} />
            <View style={styles.actions}>
              <TouchableOpacity accessibilityRole="button" style={styles.button} onPress={onClose}>
                <Text style={styles.label}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" style={[styles.button, styles.selected]} onPress={save}>
                <Text style={styles.buttonText}>Save Changes</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' },
  scroll: { flexGrow: 1, justifyContent: 'flex-end' },
  box: { backgroundColor: COLORS.surface, padding: 24, paddingBottom: 36, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  heading: { color: COLORS.textPrimary, fontSize: 20, fontWeight: 'bold', marginBottom: 16 },
  label: { color: COLORS.textSecondary, fontSize: 13, marginBottom: 6 },
  input: { backgroundColor: COLORS.background, color: COLORS.textPrimary, borderWidth: 1, borderColor: COLORS.border,
    borderRadius: 10, padding: 13, marginBottom: 12 },
  notes: { minHeight: 72, textAlignVertical: 'top' },
  row: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  chip: { flex: 1, padding: 12, borderRadius: 10, backgroundColor: COLORS.background, alignItems: 'center' },
  selected: { backgroundColor: COLORS.accent },
  buttonText: { color: '#FFF', fontWeight: '600' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 8 },
  button: { minHeight: 44, justifyContent: 'center', padding: 13, borderRadius: 10 },
});
