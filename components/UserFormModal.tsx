'use client';

import { useEffect } from 'react';
import { Form, Input, Modal } from 'antd';
import { isValidIranNationalId, normalizeDigits } from '@/lib/shared';

/**
 * The one "create / edit user" popup, shared by both panels (super admin + operator) and by the
 * course page, so the user-entry experience is identical everywhere (operator features are
 * mirrored 1:1 for the super admin). Fields: full name, mobile, national ID (کد ملی) — plus
 * username/password only in the staff variant.
 */

export interface UserFormValues {
  fullName: string;
  phone: string;
  nationalId: string;
  username?: string;
  password?: string;
}

export interface UserFormInitial {
  id?: number;
  fullName?: string;
  phone?: string;
  username?: string | null;
  nationalId?: string | null;
}

interface UserFormModalProps {
  open: boolean;
  title: string;
  okText?: string;
  cancelText?: string;
  confirmLoading?: boolean;
  variant?: 'participant' | 'staff';
  initial?: UserFormInitial | null;
  onOk: (values: UserFormValues) => void | Promise<void>;
  onCancel: () => void;
}

/** Persian/Arabic digits → Latin, non-digits stripped, at most 10 (the stored shape). */
function nationalIdFromEvent(event: { target: { value: string } }): string {
  return normalizeDigits(event.target.value).replace(/\D/g, '').slice(0, 10);
}

export default function UserFormModal({
  open,
  title,
  okText = 'ذخیره',
  cancelText = 'انصراف',
  confirmLoading = false,
  variant = 'participant',
  initial = null,
  onOk,
  onCancel,
}: UserFormModalProps) {
  const [form] = Form.useForm();
  const isStaff = variant === 'staff';
  const editing = !!initial?.id;

  useEffect(() => {
    if (!open) return;
    if (initial?.id) {
      form.setFieldsValue({
        fullName: initial.fullName,
        phone: initial.phone,
        username: initial.username ?? undefined,
        nationalId: initial.nationalId ?? undefined,
        password: undefined,
      });
    } else {
      form.resetFields();
    }
  }, [open, initial, form]);

  const submit = async () => {
    const values = await form.validateFields();
    await onOk(values);
  };

  return (
    <Modal
      title={title}
      open={open}
      onCancel={onCancel}
      onOk={() => void submit()}
      okText={okText}
      cancelText={cancelText}
      confirmLoading={confirmLoading}
      forceRender
    >
      <Form form={form} layout="vertical">
        <Form.Item label="نام کامل" name="fullName" rules={[{ required: true, message: 'نام کامل را وارد کنید' }]}>
          <Input placeholder="نام و نام خانوادگی" />
        </Form.Item>
        <Form.Item
          label="شماره موبایل"
          name="phone"
          rules={[{ required: true, message: 'شماره موبایل را وارد کنید' }]}
        >
          <Input placeholder="09xxxxxxxxx" dir="ltr" />
        </Form.Item>
        <Form.Item
          label="کد ملی"
          name="nationalId"
          getValueFromEvent={nationalIdFromEvent}
          rules={[
            { required: !editing, message: 'کد ملی را وارد کنید' },
            () => ({
              validator(_, value: string) {
                if (!value) return editing ? Promise.resolve() : Promise.resolve();
                if (!isValidIranNationalId(value)) {
                  return Promise.reject(new Error('کد ملی واردشده معتبر نیست'));
                }
                return Promise.resolve();
              },
            }),
          ]}
          extra="کد ملی ۱۰ رقمی و یکتاست؛ اگر با صفر شروع می‌شود، صفرها را وارد کنید."
        >
          <Input placeholder="کد ملی ۱۰ رقمی" dir="ltr" inputMode="numeric" />
        </Form.Item>
        {isStaff && (
          <>
            <Form.Item
              label="نام کاربری"
              name="username"
              rules={[{ required: true, message: 'نام کاربری را وارد کنید' }]}
              extra="ورود اپراتور با نام کاربری و رمز عبور انجام می‌شود."
            >
              <Input dir="ltr" placeholder="username" autoComplete="off" />
            </Form.Item>
            <Form.Item
              label="رمز عبور"
              name="password"
              rules={editing ? [] : [{ required: true, message: 'رمز عبور را وارد کنید' }]}
              extra={editing ? 'برای تغییر رمز پر کنید؛ در غیر این صورت خالی بماند.' : 'حداقل ۸ کاراکتر.'}
            >
              <Input.Password dir="ltr" autoComplete="new-password" />
            </Form.Item>
          </>
        )}
      </Form>
    </Modal>
  );
}
